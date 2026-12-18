import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StorageCleaner } from '../../src/main/storage/storage-cleaner'
import { defaultState } from '../../src/main/store'
import {
  ADVICE_AGES,
  type AdviceAges,
  type AutoCleanup,
  type CleanupRun,
  type FreeItem,
  type FreeKind,
  type StorageAdvice
} from '../../src/shared/storage'

const HOUR = 3_600_000
const DAY = 24 * HOUR

const ITEMS: FreeItem[] = [
  { kind: 'worktrees', bytes: 300, targets: [{ id: 'task-a', bytes: 300 }] },
  {
    kind: 'chats',
    bytes: 30,
    targets: [
      { id: '/accounts/codex/a/sessions/one.jsonl', bytes: 10 },
      { id: '/accounts/codex/a/sessions/two.jsonl', bytes: 20 }
    ]
  }
]

function setup(o: { settings?: Partial<AutoCleanup>; lastRun?: CleanupRun | null } = {}): {
  cleaner: StorageCleaner
  advise: ReturnType<typeof vi.fn<(ages: AdviceAges) => Promise<FreeItem[]>>>
  free: ReturnType<typeof vi.fn<(kind: FreeKind, id: string, ages: AdviceAges) => Promise<string>>>
  runs: CleanupRun[]
  emitted: StorageAdvice[]
  freed: ReturnType<typeof vi.fn>
} {
  const advise = vi.fn(async () => ITEMS)
  const free = vi.fn(async (_kind: FreeKind, id: string) => id)
  const runs: CleanupRun[] = []
  const emitted: StorageAdvice[] = []
  const freed = vi.fn()
  let last = o.lastRun ?? null
  const cleaner = new StorageCleaner({
    advise,
    free,
    settings: () => ({ ...defaultState().settings.autoCleanup, ...o.settings }),
    lastRun: () => last,
    record: (run) => {
      runs.push(run)
      last = run
    },
    freed,
    emit: (advice) => emitted.push(advice),
    now: Date.now
  })
  return { cleaner, advise, free, runs, emitted, freed }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-16T12:00:00.000Z'))
})
afterEach(() => vi.useRealTimers())

it('checks what can be freed on start and tells the page', async () => {
  const { cleaner, advise, emitted } = setup()
  cleaner.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(advise).toHaveBeenCalledWith(ADVICE_AGES)
  expect(emitted.at(-1)).toEqual({ items: ITEMS, freed: {}, checking: false, freeing: false })
  cleaner.dispose()
})

it('tells a page that loads later what it already found', async () => {
  const { cleaner, emitted } = setup()
  await cleaner.refresh()
  emitted.length = 0
  cleaner.publish()
  expect(emitted).toEqual([{ items: ITEMS, freed: {}, checking: false, freeing: false }])
  cleaner.dispose()
  cleaner.publish()
  expect(emitted).toHaveLength(1)
})

it('frees exactly the confirmed targets that are still advised, nothing else', async () => {
  const { cleaner, free, emitted, freed } = setup()
  await cleaner.refresh()
  await expect(
    cleaner.free([
      { kind: 'chats', ids: ['/accounts/codex/a/sessions/one.jsonl', '/somewhere/else.jsonl'] }
    ])
  ).rejects.toThrow('Could not free one item')
  expect(free.mock.calls).toEqual([['chats', '/accounts/codex/a/sessions/one.jsonl', ADVICE_AGES]])
  expect(emitted.at(-1)?.freed).toEqual({
    chats: [{ id: '/accounts/codex/a/sessions/one.jsonl', bytes: 10 }]
  })
  expect(freed).toHaveBeenCalledTimes(1)
})

it('reports a target that was kept because it changed, and still frees the rest', async () => {
  const { cleaner, free, emitted } = setup()
  free.mockImplementation(async (_kind, id) => {
    if (id === 'task-a') throw new Error('It has uncommitted files.')
    return id
  })
  await cleaner.refresh()
  await expect(
    cleaner.free([
      { kind: 'worktrees', ids: ['task-a'] },
      { kind: 'chats', ids: ['/accounts/codex/a/sessions/two.jsonl'] }
    ])
  ).rejects.toThrow('It has uncommitted files.')
  expect(emitted.at(-1)).toMatchObject({
    freed: { chats: [{ id: '/accounts/codex/a/sessions/two.jsonl', bytes: 20 }] },
    freeing: false
  })
})

it('cleans up on its own only when turned on', async () => {
  const { cleaner, free, runs } = setup()
  cleaner.start()
  await vi.advanceTimersByTimeAsync(3 * DAY)
  expect(free).not.toHaveBeenCalled()
  expect(runs).toEqual([])
  cleaner.dispose()
})

it('once a day frees the chosen kinds past the chosen age and keeps a record', async () => {
  const { cleaner, advise, free, runs } = setup({
    settings: { on: true, ageDays: 60, kinds: ['chats'] }
  })
  cleaner.start()
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(advise).toHaveBeenCalledWith({ worktrees: 60, packages: 60, chats: 60 })
  expect(free.mock.calls.map(([kind, id]) => [kind, id])).toEqual([
    ['chats', '/accounts/codex/a/sessions/one.jsonl'],
    ['chats', '/accounts/codex/a/sessions/two.jsonl']
  ])
  expect(runs).toEqual([
    {
      at: '2026-11-16T13:00:00.000Z',
      bytes: 30,
      items: ['/accounts/codex/a/sessions/one.jsonl', '/accounts/codex/a/sessions/two.jsonl'],
      more: 0
    }
  ])
  await vi.advanceTimersByTimeAsync(DAY - HOUR)
  expect(runs).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(runs).toHaveLength(2)
  cleaner.dispose()
})

it('stops its daily timer when the app quits', async () => {
  const { cleaner, free } = setup({ settings: { on: true } })
  cleaner.start()
  await vi.advanceTimersByTimeAsync(0)
  cleaner.dispose()
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(2 * DAY)
  expect(free).not.toHaveBeenCalled()
})
