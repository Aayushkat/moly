import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StorageCleaner } from '../../src/main/storage/storage-cleaner'
import { defaultState } from '../../src/main/store'
import {
  ADVICE_AGES,
  type AdviceAges,
  type AdviceResult,
  type AutoCleanup,
  type CleanupRun,
  type FreeItem,
  type FreeKind,
  type StorageAdvice
} from '../../src/shared/storage'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const MINUTE = 60_000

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
  advise: ReturnType<typeof vi.fn<(ages: AdviceAges) => Promise<AdviceResult>>>
  free: ReturnType<typeof vi.fn<(kind: FreeKind, id: string, ages: AdviceAges) => Promise<string>>>
  runs: CleanupRun[]
  emitted: StorageAdvice[]
  freed: ReturnType<typeof vi.fn>
  idleMs: ReturnType<typeof vi.fn<() => number>>
} {
  const advise = vi.fn<(_ages: AdviceAges) => Promise<AdviceResult>>(async () => ({
    items: ITEMS,
    kept: []
  }))
  const free = vi.fn(async (_kind: FreeKind, id: string) => id)
  const runs: CleanupRun[] = []
  const emitted: StorageAdvice[] = []
  const freed = vi.fn()
  const idleMs = vi.fn(() => 10 * MINUTE)
  let last = o.lastRun ?? null
  const cleaner = new StorageCleaner({
    advise,
    free,
    label: (kind, id) => (kind === 'worktrees' ? 'Task A' : id),
    settings: () => ({ ...defaultState().settings.autoCleanup, ...o.settings }),
    lastRun: () => last,
    record: (run) => {
      runs.push(run)
      last = run
    },
    freed,
    emit: (advice) => emitted.push(advice),
    now: Date.now,
    idleMs
  })
  return { cleaner, advise, free, runs, emitted, freed, idleMs }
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
      ageDays: 60,
      kept: [],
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

it('waits through a busy day and starts at the first idle retry', async () => {
  const { cleaner, advise, free, runs, idleMs } = setup({
    settings: { on: true, kinds: ['worktrees', 'chats'] }
  })
  idleMs.mockReturnValue(0)
  cleaner.start()
  await vi.advanceTimersByTimeAsync(2 * DAY)
  expect(free).not.toHaveBeenCalled()
  expect(runs).toEqual([])
  expect(advise).toHaveBeenCalledTimes(1 + 2 * 24)
  expect(vi.getTimerCount()).toBe(2)

  idleMs.mockReturnValue(10 * MINUTE - 1)
  await vi.advanceTimersByTimeAsync(5 * MINUTE)
  expect(free).not.toHaveBeenCalled()
  idleMs.mockReturnValue(10 * MINUTE)
  await vi.advanceTimersByTimeAsync(5 * MINUTE)
  expect(runs).toHaveLength(1)
  expect(free).toHaveBeenCalledTimes(3)
  expect(vi.getTimerCount()).toBe(1)
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(runs).toHaveLength(1)
  cleaner.dispose()
})

it('clears the idle retry and hourly timer when the app quits', async () => {
  const { cleaner, free, idleMs } = setup({ settings: { on: true } })
  idleMs.mockReturnValue(0)
  cleaner.start()
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(vi.getTimerCount()).toBe(2)
  cleaner.dispose()
  expect(vi.getTimerCount()).toBe(0)
  idleMs.mockReturnValue(10 * MINUTE)
  await vi.advanceTimersByTimeAsync(DAY)
  expect(free).not.toHaveBeenCalled()
})

it('cancels a pending idle run when automatic cleanup is turned off', async () => {
  const settings = { on: true }
  const { cleaner, free, idleMs } = setup({ settings })
  idleMs.mockReturnValue(0)
  cleaner.start()
  await vi.advanceTimersByTimeAsync(HOUR)
  settings.on = false
  idleMs.mockReturnValue(10 * MINUTE)
  await vi.advanceTimersByTimeAsync(5 * MINUTE)
  expect(free).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(1)
  cleaner.dispose()
})

it('finishes a started run when the person becomes active again', async () => {
  const { cleaner, free, runs, idleMs } = setup({
    settings: { on: true, kinds: ['worktrees', 'chats'] }
  })
  free.mockImplementation(async (_kind, id) => {
    idleMs.mockReturnValue(0)
    return id
  })
  cleaner.start()
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(free).toHaveBeenCalledTimes(3)
  expect(runs).toHaveLength(1)
  cleaner.dispose()
})

it('rechecks whether cleanup is due after waiting behind a running cleanup', async () => {
  const { cleaner, free, runs } = setup({ settings: { on: true, kinds: ['worktrees', 'chats'] } })
  let finish: (value: string) => void = () => undefined
  free.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve
      })
  )
  cleaner.start()
  await vi.advanceTimersByTimeAsync(3 * HOUR)
  expect(free).toHaveBeenCalledTimes(1)
  finish('task-a')
  await vi.advanceTimersByTimeAsync(0)
  expect(free).toHaveBeenCalledTimes(3)
  expect(runs).toHaveLength(1)
  cleaner.dispose()
})

it('records only chosen kept kinds and records a refusal once in each daily run', async () => {
  const { cleaner, advise, free, runs } = setup({
    settings: { on: true, kinds: ['worktrees', 'chats'] }
  })
  const kept: AdviceResult['kept'] = [
    { kind: 'worktrees', reason: 'uncommitted', count: 2, labels: ['Task B', 'Task C'] },
    { kind: 'chats', reason: 'recent', count: 1, labels: ['~/recent'] },
    { kind: 'packages', reason: 'openSession', count: 1, labels: ['Task D'] }
  ]
  advise.mockResolvedValue({ items: ITEMS, kept })
  free.mockImplementation(async (kind, id) => {
    if (kind === 'worktrees') throw new Error('It has uncommitted files.')
    return id
  })
  cleaner.start()
  await vi.advanceTimersByTimeAsync(HOUR)
  const expected = [
    ...kept.slice(0, 2),
    {
      kind: 'worktrees',
      reason: 'refused',
      count: 1,
      labels: ['Task A · It has uncommitted files.']
    }
  ]
  expect(runs[0]).toMatchObject({ ageDays: 14, bytes: 30, kept: expected })
  await vi.advanceTimersByTimeAsync(DAY)
  expect(runs).toHaveLength(2)
  expect(runs[1].kept).toEqual(expected)
  expect(runs[0].kept).toEqual(expected)
  expect(kept).toHaveLength(3)
  cleaner.dispose()
})

it('bounds removed and refused labels while retaining their counts, even when nothing went', async () => {
  const { cleaner, advise, free, runs } = setup({ settings: { on: true, kinds: ['chats'] } })
  const targets = Array.from({ length: 60 }, (_, i) => ({ id: `chat-${i}`, bytes: 1 }))
  advise.mockResolvedValue({ items: [{ kind: 'chats', bytes: 60, targets }], kept: [] })
  free.mockRejectedValue(new Error('The log is in use.'))
  cleaner.start()
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(runs[0]).toMatchObject({ bytes: 0, items: [], more: 0 })
  expect(runs[0].kept).toEqual([
    {
      kind: 'chats',
      reason: 'refused',
      count: 60,
      labels: targets.slice(0, 5).map(({ id }) => `${id} · The log is in use.`)
    }
  ])
  free.mockImplementation(async (_kind, id) => id)
  await vi.advanceTimersByTimeAsync(DAY)
  expect(runs[1]).toMatchObject({ bytes: 60, more: 10, kept: [] })
  expect(runs[1].items).toEqual(targets.slice(0, 50).map(({ id }) => id))
  cleaner.dispose()
})
