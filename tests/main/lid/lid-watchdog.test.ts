import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyLid } from '../../../src/main/lid/lid-action'
import { readLidBackup } from '../../../src/main/lid/lid-backup'
import { addLidHolder, lidHoldersDir, type LidHolder } from '../../../src/main/lid/lid-holders'
import type { Powercfg } from '../../../src/main/lid/powercfg'
import {
  lidWatchdog,
  restoreAbandonedLid,
  watchdogArgs,
  watchedEnd,
  type AbandonedLidDeps
} from '../../../src/main/lid/lid-watchdog'
import { tEnglish } from '../../../src/renderer/src/strings/t'
import { BALANCED, fakeWindows, SLEEP } from './fake-windows'

class FakeChild extends EventEmitter {
  killed = 0
  kill(): boolean {
    this.killed++
    return true
  }
  unref = vi.fn()
}

const spawned = vi.hoisted(() => ({ children: [] as unknown[], args: [] as unknown[] }))
vi.mock(import('../../../src/main/process/spawn'), async (importOriginal) => ({
  ...(await importOriginal()),
  spawnDetached: (_command: string, args: readonly string[], env: NodeJS.ProcessEnv) => {
    spawned.args.push({ args, runAsNode: env['ELECTRON_RUN_AS_NODE'], lid: env['MOLY_TEST_LID'] })
    const child = spawned.children.shift()
    if (child instanceof Error) throw child
    return child as ChildProcess
  }
}))

const STARTED = 1_700_000_000_000

let folder: string
let backupFile: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'moly-lid-watchdog-'))
  backupFile = join(folder, 'Moly Lab', 'lid-action-backup.json')
})
afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

function deps(run: Powercfg, running: ReadonlySet<number>): AbandonedLidDeps {
  return {
    lid: { run, backupFile },
    holders: lidHoldersDir(backupFile),
    alive: (holder: LidHolder) => running.has(holder.pid),
    running: (pid) => running.has(pid),
    unreadable: (error) => {
      throw error
    }
  }
}

// A Moly with this pid holds the lid for the adapter, as LidHold leaves it.
function held(run: Powercfg, pid: number): void {
  addLidHolder(lidHoldersDir(backupFile), { pid, startedAt: STARTED })
  applyLid({ run, backupFile }, 'adapter', pid)
}

it('puts the lid back once the Moly it watches was ended without doing so', () => {
  const windows = fakeWindows()
  held(windows.run, 7)
  expect(windows.schemes.get(BALANCED)?.ac).toBe(0)

  expect(restoreAbandonedLid(deps(windows.run, new Set()), 7)?.restored).toEqual({ ac: SLEEP })
  expect(windows.schemes.get(BALANCED)).toEqual({ ac: SLEEP, dc: SLEEP })
  expect(existsSync(backupFile)).toBe(false)
  expect(existsSync(join(lidHoldersDir(backupFile), '7'))).toBe(false)
})

it('leaves the backup of a Moly that started after a fast restart and holds the lid again', () => {
  const windows = fakeWindows()
  // Its holder file is not written yet when the watchdog looks, only its backup.
  applyLid({ run: windows.run, backupFile }, 'adapter', 8)

  expect(restoreAbandonedLid(deps(windows.run, new Set([8])), 7)).toBeNull()
  expect(windows.schemes.get(BALANCED)?.ac).toBe(0)
  expect(readLidBackup(backupFile)?.pid).toBe(8)
})

it('leaves the lid to another Moly that still holds it', () => {
  const windows = fakeWindows()
  held(windows.run, 7)
  addLidHolder(lidHoldersDir(backupFile), { pid: 8, startedAt: STARTED })

  expect(restoreAbandonedLid(deps(windows.run, new Set([8])), 7)).toBeNull()
  expect(restoreAbandonedLid(deps(windows.run, new Set([8])), null)).toBeNull()
  expect(windows.schemes.get(BALANCED)?.ac).toBe(0)
})

it('puts back a backup whose owner ended first, once the last holder is gone', () => {
  const windows = fakeWindows()
  held(windows.run, 7)
  addLidHolder(lidHoldersDir(backupFile), { pid: 8, startedAt: STARTED })

  expect(restoreAbandonedLid(deps(windows.run, new Set()), 8)?.backup.pid).toBe(7)
  expect(windows.schemes.get(BALANCED)).toEqual({ ac: SLEEP, dc: SLEEP })
})

it('puts back a left backup for the uninstaller once no Moly holds the lid', () => {
  const windows = fakeWindows()
  held(windows.run, 7)

  expect(restoreAbandonedLid(deps(windows.run, new Set([7])), null)).toBeNull()
  expect(restoreAbandonedLid(deps(windows.run, new Set()), null)?.restored).toEqual({ ac: SLEEP })
  expect(windows.schemes.get(BALANCED)).toEqual({ ac: SLEEP, dc: SLEEP })
})

it('leaves the lid when the backup is replaced while it restores', () => {
  const windows = fakeWindows()
  held(windows.run, 7)
  const run: Powercfg = (args) => {
    // A Moly starting meanwhile puts the old backup back and holds the lid with its own.
    if (args[0] === '/getactivescheme' && readLidBackup(backupFile)?.pid === 7) {
      rmSync(backupFile)
      windows.schemes.set(BALANCED, { ac: SLEEP, dc: SLEEP })
      applyLid({ run: windows.run, backupFile }, 'adapter', 8)
    }
    return windows.run(args)
  }

  expect(restoreAbandonedLid(deps(run, new Set([8])), 7)).toBeNull()
  expect(windows.schemes.get(BALANCED)?.ac).toBe(0)
  expect(readLidBackup(backupFile)?.pid).toBe(8)
})

it('reads a Moly to watch and its log, or --restore alone', () => {
  expect(watchdogArgs(['42', String(STARTED), 'C:\\start.log'])).toEqual({
    kind: 'watch',
    moly: { pid: 42, startedAt: STARTED },
    log: 'C:\\start.log'
  })
  expect(watchdogArgs(['--restore'])).toEqual({ kind: 'restore' })
  for (const argv of [
    [],
    ['42', 'log'],
    ['42', '1.5', 'log'],
    ['0', '1', 'log'],
    ['--restore', 'x']
  ]) {
    expect(watchdogArgs(argv)).toBeNull()
  }
})

it('waits while the Moly runs and wakes when its pid goes to a later process', async () => {
  let polls = 0
  const sleep = (): Promise<void> => {
    polls++
    return Promise.resolve()
  }
  const moly = { pid: 7, startedAt: STARTED }
  await watchedEnd(moly, { running: () => polls < 5, alive: () => true, sleep })
  expect(polls).toBe(5)

  polls = 0
  await watchedEnd(moly, { running: () => true, alive: () => false, sleep })
  expect(polls).toBe(59)
})

it('runs one watchdog, on the lid Moly was given, while Moly holds the lid, stops it when the hold ends, and says when it cannot start', () => {
  spawned.args.length = 0
  vi.stubEnv('MOLY_TEST_LID', 'fake lid')
  const errors: string[] = []
  const holding = lidWatchdog({
    script: 'lid-watchdog.js',
    execPath: 'Moly Lab.exe',
    self: { pid: 7, startedAt: STARTED },
    log: 'start.log',
    onError: (message) => errors.push(message)
  })
  const first = new FakeChild()
  const second = new FakeChild()
  spawned.children.push(first, second, new Error('spawn EINVAL'), new FakeChild())

  holding(true)
  holding(true)
  expect(spawned.args).toEqual([
    {
      args: ['lid-watchdog.js', '7', String(STARTED), 'start.log'],
      runAsNode: '1',
      lid: 'fake lid'
    }
  ])
  holding(false)
  expect(first.killed).toBe(1)

  holding(true)
  second.emit('exit', 1)
  holding(true)
  expect(errors).toEqual([tEnglish('errors.lidWatchdogNotStarted', { reason: 'spawn EINVAL' })])
  holding(true)
  expect(spawned.args).toHaveLength(4)
  expect(second.killed).toBe(0)
})
