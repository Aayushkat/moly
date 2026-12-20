import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as atomic from '../../src/main/atomic-write'
import { LimitHistoryStore } from '../../src/main/limits/limit-history-store'
import type { LimitHistory, LimitSnapshot } from '../../src/shared/types'

vi.mock('electron', () => ({ app: { getPath: () => '/app/data' } }))

const NOW = Date.parse('2026-12-18T12:00:00Z')
const FIVE_MIN = 5 * 60 * 1000
let dir: string
let file: string
const report = vi.fn()
const accountIds = ['a', 'b']

function reading(accountId: string, usedPct: number, at = NOW): LimitSnapshot {
  return {
    accountId,
    fiveHour: { usedPct, resetsAt: null },
    weekly: null,
    fetchedAt: new Date(at).toISOString(),
    source: 'oauth-usage',
    stale: false
  }
}

async function saved(): Promise<LimitHistory> {
  return JSON.parse(await readFile(file, 'utf8')) as LimitHistory
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.setSystemTime(NOW)
  dir = await mkdtemp(join(tmpdir(), 'limit-history-'))
  file = join(dir, 'limit-history.json')
  report.mockReset()
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

function newStore(): LimitHistoryStore {
  return new LimitHistoryStore({ file, accountIds: () => accountIds, report })
}

it('writes once, five minutes after the first change, however many readings arrive', async () => {
  const write = vi.spyOn(atomic, 'writeAtomically')
  const store = newStore()
  await store.load()
  store.record([reading('a', 10)])
  vi.setSystemTime(NOW + 60_000)
  store.record([reading('a', 30, NOW + 60_000)])
  await vi.advanceTimersByTimeAsync(FIVE_MIN - 1)
  expect(write).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(write).toHaveBeenCalledTimes(1)
  await vi.waitFor(async () => expect((await saved())['a']['fiveHour']).toHaveLength(2))
})

it('keeps the history across a restart', async () => {
  const first = newStore()
  await first.load()
  first.record([reading('a', 10)])
  await first.flush()
  const second = newStore()
  await second.load()
  second.record([reading('a', 40, NOW + 1000)])
  await second.flush()
  expect((await saved())['a']['fiveHour'].map((point) => point[1])).toEqual([10, 40])
})

it('writes nothing when a reading repeats the last one', async () => {
  const write = vi.spyOn(atomic, 'writeAtomically')
  const store = newStore()
  await store.load()
  store.record([reading('a', 10)])
  await store.flush()
  store.record([reading('a', 10)])
  await store.flush()
  expect(write).toHaveBeenCalledTimes(1)
})

it('drops the points older than 14 days when it loads', async () => {
  const old = Math.floor(NOW / 1000) - 15 * 24 * 3600
  const fresh = Math.floor(NOW / 1000) - 3600
  await writeFile(
    file,
    JSON.stringify({
      a: {
        fiveHour: [
          [old, 5, null],
          [fresh, 6, null]
        ]
      }
    })
  )
  const store = newStore()
  await store.load()
  store.record([reading('b', 1)])
  await store.flush()
  expect((await saved())['a']['fiveHour']).toEqual([[fresh, 6, null]])
})

it('starts empty from a missing file', async () => {
  const store = newStore()
  await store.load()
  store.record([reading('b', 1)])
  await store.flush()
  expect(Object.keys(await saved())).toEqual(['b'])
  expect(report).not.toHaveBeenCalled()
})

it('starts empty from an unparsable file and replaces it', async () => {
  await writeFile(file, '{not json')
  const store = newStore()
  await store.load()
  store.record([reading('b', 1)])
  await store.flush()
  expect(Object.keys(await saved())).toEqual(['b'])
  expect(report).not.toHaveBeenCalled()
})

it('reports a file it cannot read and never overwrites it', async () => {
  await mkdir(file)
  const write = vi.spyOn(atomic, 'writeAtomically')
  const store = newStore()
  await store.load()
  store.record([reading('a', 1)])
  await store.flush()
  expect(report).toHaveBeenCalledTimes(1)
  expect(report.mock.calls[0][0]).toContain('EISDIR')
  expect(write).not.toHaveBeenCalled()
})

it('drops the history of accounts that no longer exist when it loads', async () => {
  const at = Math.floor(NOW / 1000) - 60
  await writeFile(
    file,
    JSON.stringify({ a: { fiveHour: [[at, 5, null]] }, gone: { fiveHour: [[at, 7, null]] } })
  )
  const store = newStore()
  await store.load()
  await store.flush()
  expect(Object.keys(await saved())).toEqual(['a'])
})

it('ignores readings of an account that no longer exists', async () => {
  const store = newStore()
  await store.load()
  store.record([reading('a', 10), reading('gone', 20)])
  await store.flush()
  expect(Object.keys(await saved())).toEqual(['a'])
})

it('removes a forgotten account from the file', async () => {
  const store = newStore()
  await store.load()
  store.record([reading('a', 10), reading('b', 20)])
  await store.flush()
  store.forget('a')
  await store.flush()
  expect(Object.keys(await saved())).toEqual(['b'])
})

it('reports a failed write and writes again with the next change', async () => {
  const write = vi
    .spyOn(atomic, 'writeAtomically')
    .mockRejectedValueOnce(Object.assign(new Error('full'), { code: 'ENOSPC' }))
  const store = newStore()
  await store.load()
  store.record([reading('a', 10)])
  await store.flush()
  expect(report.mock.calls[0][0]).toContain('ENOSPC')
  vi.setSystemTime(NOW + 1000)
  store.record([reading('a', 40, NOW + 1000)])
  await vi.advanceTimersByTimeAsync(FIVE_MIN)
  expect(write).toHaveBeenCalledTimes(2)
  await vi.waitFor(async () => expect((await saved())['a']['fiveHour']).toHaveLength(2))
})

it("reads one account's series before they are written, and none for an account without any", async () => {
  const store = newStore()
  await store.load()
  store.record([reading('a', 10)])
  expect(store.read('a')).toEqual({ fiveHour: [[NOW / 1000, 10, null]] })
  expect(store.read('b')).toEqual({})
})
