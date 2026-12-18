import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RunProgram } from '../../../src/main/lid/sleep-permission'
import { macSleepSwitch, type SleepSwitch } from '../../../src/main/lid/sleep-switch'
import { tEnglish } from '../../../src/renderer/src/strings/t'

let folder: string
let marker: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'moly-sleep-switch-'))
  marker = join(folder, 'mac-sleep-off')
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const CANCELLED = Object.assign(new Error('Command failed'), {
  code: 1,
  stderr: '0:94: execution error: User canceled. (-128)\n'
})

function sleepSwitch(run: RunProgram): {
  allowedNow: ReturnType<typeof vi.fn>
  removedNow: ReturnType<typeof vi.fn>
  sleepSwitch: SleepSwitch
} {
  const allowedNow = vi.fn()
  const removedNow = vi.fn()
  return {
    allowedNow,
    removedNow,
    sleepSwitch: macSleepSwitch({ run, marker, allowedNow, removedNow })
  }
}

// The root script osascript was given: the item after the AppleScript lines.
const scriptOf = (run: ReturnType<typeof vi.fn<RunProgram>>): string => {
  const args = run.mock.calls[0]?.[1] ?? []
  return args[args.length - 2] ?? ''
}

it('lets a waiting hold try again only once the permission is allowed', async () => {
  const cancelled = sleepSwitch(vi.fn<RunProgram>(() => Promise.reject(CANCELLED)))
  expect(await cancelled.sleepSwitch.allow()).toBe('cancelled')
  expect(cancelled.allowedNow).not.toHaveBeenCalled()

  const done = sleepSwitch(vi.fn<RunProgram>(async () => ''))
  expect(await done.sleepSwitch.allow()).toBe('done')
  expect(done.allowedNow).toHaveBeenCalledOnce()
  expect(done.removedNow).not.toHaveBeenCalled()
})

it('switches sleep back on in the remove script only while Moly holds it off, then lets the hold go', async () => {
  const run = vi.fn<RunProgram>(async () => '')
  const free = sleepSwitch(run)
  expect(await free.sleepSwitch.remove()).toBe('done')
  expect(scriptOf(run)).toBe("/bin/rm -f '/etc/sudoers.d/molylab-lid'")
  expect(free.removedNow).toHaveBeenCalledOnce()

  writeFileSync(marker, '')
  const heldRun = vi.fn<RunProgram>(async () => '')
  await sleepSwitch(heldRun).sleepSwitch.remove()
  expect(scriptOf(heldRun)).toMatch(/^\/usr\/bin\/pmset -a disablesleep 0 && \/bin\/rm -f /)
})

it('keeps one administrator prompt at a time, and closes it on dispose', async () => {
  const run = vi.fn<RunProgram>(
    (_file, _args, options) =>
      new Promise((_resolve, reject) =>
        options?.signal?.addEventListener('abort', () => reject(CANCELLED))
      )
  )
  const { sleepSwitch: open, allowedNow } = sleepSwitch(run)
  const first = open.allow()
  await expect(open.remove()).rejects.toThrow(tEnglish('errors.macSleepPromptOpen'))
  expect(run).toHaveBeenCalledOnce()
  open.dispose()
  expect(await first).toBe('cancelled')
  expect(allowedNow).not.toHaveBeenCalled()
})
