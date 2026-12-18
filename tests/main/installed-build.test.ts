import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { InstalledBuild, newerBuild, readBuild } from '../../src/main/installed-build'

const running = { builtAt: '2026-11-14T08:00:00.000Z' }
const newer = { ...running, builtAt: '2026-11-14T08:01:00.000Z' }

it('recognizes newer build timestamps, ignoring equal, older and invalid identities', () => {
  expect(newerBuild(running, newer)).toBe(true)
  for (const installed of [
    running,
    { ...running, builtAt: 'invalid' },
    { builtAt: '2026-11-13T08:00:00.000Z' }
  ])
    expect(newerBuild(running, installed)).toBe(false)
  expect(newerBuild(newer, running)).toBe(false)
  expect(newerBuild({ builtAt: 'invalid' }, newer)).toBe(false)
})

it('coalesces focus and periodic checks, emits changes and ignores late results after disposal', async () => {
  const read = vi.fn(async () => newer)
  const changed = vi.fn()
  const report = vi.fn()
  const monitor = new InstalledBuild({ running, read, changed, report })
  await Promise.all([monitor.check(0), monitor.check(0)])
  expect(read).toHaveBeenCalledOnce()
  expect(monitor.available).toBe(true)
  expect(changed).toHaveBeenCalledOnce()
  await monitor.check(179_999)
  expect(read).toHaveBeenCalledOnce()
  await monitor.check(180_000)
  expect(read).toHaveBeenCalledTimes(2)
  expect(changed).toHaveBeenCalledOnce()
  const pending = Promise.withResolvers<typeof running>()
  read.mockReturnValue(pending.promise)
  const checking = monitor.check(360_000)
  monitor.dispose()
  pending.resolve(running)
  await checking
  await monitor.check(540_000)
  expect(read).toHaveBeenCalledTimes(3)
  expect(changed).toHaveBeenCalledOnce()
})

it('reports a failed read and retries on the next permitted check', async () => {
  const error = new Error('read failed')
  const read = vi.fn(async () => newer).mockRejectedValueOnce(error)
  const report = vi.fn()
  const monitor = new InstalledBuild({ running, read, changed: vi.fn(), report })
  await monitor.check(0)
  expect(report).toHaveBeenCalledWith(error)
  await monitor.check(180_000)
  expect(monitor.available).toBe(true)
})

it('reads bundle metadata, tolerates replacement gaps and reports malformed files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'moly-build-'))
  const path = join(root, 'build.json')
  try {
    expect(await readBuild(path)).toBeNull()
    await writeFile(path, JSON.stringify(newer))
    expect(await readBuild(path)).toEqual(newer)
    await writeFile(path, '{')
    await expect(readBuild(path)).rejects.toThrow('Could not check the installed version')
    await writeFile(path, '{}')
    await expect(readBuild(path)).rejects.toThrow('Could not check the installed version')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('wires focus and three-minute checks and cleans up the timer and listener', async () => {
  vi.useFakeTimers()
  try {
    const window = new EventEmitter()
    const read = vi.fn(async () => newer)
    const monitor = new InstalledBuild({ running, read, changed: vi.fn(), report: vi.fn() })
    const stop = monitor.watch(window)
    await vi.advanceTimersByTimeAsync(0)
    expect(read).toHaveBeenCalledOnce()
    window.emit('focus')
    await vi.advanceTimersByTimeAsync(179_999)
    expect(read).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    expect(read).toHaveBeenCalledTimes(2)
    stop()
    expect(window.listenerCount('focus')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
