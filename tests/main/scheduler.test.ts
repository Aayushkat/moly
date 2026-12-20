import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LATE_MS, missesInARow, Scheduler } from '../../src/main/schedules/scheduler'
import { MAX_MISSES, MAX_RUNS_PER_DAY } from '../../src/shared/schedule-time'
import type { SessionManager } from '../../src/main/agents/session-manager'
import type { AppNotification } from '../../src/main/notifier'
import { StateStore } from '../../src/main/store'
import { t } from '../../src/renderer/src/strings/t'
import type { ScheduleInput, Session } from '../../src/shared/types'
import { sessionOf, taskOf } from '../fixtures/session'

vi.mock('electron', () => ({ app: { getPath: () => '/app/data' } }))

const HOUR = 3_600_000
const DAY = 24 * HOUR
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]
const PROMPT = 'Check the open pull requests'

let dir: string
let store: StateStore
let power: EventEmitter
let notified: AppNotification[]
let failures: unknown[]
let exhausted: number | null
let slept: number
let removeTask: (taskId: string) => void
let scheduler: Scheduler
let created: number

const createSession = vi.fn<SessionManager['createSession']>()
const enqueue = vi.fn<SessionManager['enqueue']>()
const removeSession = vi.fn<SessionManager['removeSession']>()

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 14, 8, 0))
  dir = mkdtempSync(join(tmpdir(), 'scheduler-'))
  store = new StateStore(join(dir, 'state.json'))
  store.update((draft) => {
    draft.projects.push({
      id: 'project',
      spaceId: draft.spaces[0].id,
      name: 'Repo',
      slug: 'repo',
      repoPath: dir,
      secrets: [],
      overrides: {}
    })
    draft.tasks.push(taskOf('a'), taskOf('b'), taskOf('home', { orchestratorHome: true }))
  })
  power = new EventEmitter()
  notified = []
  failures = []
  exhausted = null
  slept = 0
  created = 0
  createSession.mockReset().mockImplementation(async (taskId, agent) => {
    const session = sessionOf(`run-${++created}`, { taskId, agent, status: 'running' })
    store.update((draft) => {
      draft.sessions.push(session)
    })
    return { session }
  })
  enqueue.mockReset().mockResolvedValue({ queued: false })
  removeSession.mockReset().mockResolvedValue()
  scheduler = new Scheduler({
    store,
    sessions: {
      createSession,
      enqueue,
      removeSession,
      isWorking: () => false,
      onTaskRemoved: (listener) => {
        removeTask = listener
        return () => {}
      }
    },
    limits: { all: () => [], snapshot: () => null, exhaustedUntil: () => exhausted },
    notify: (notification) => notified.push(notification),
    power,
    failed: (error) => failures.push(error),
    now: () => Date.now() + slept
  })
  scheduler.start()
})

afterEach(async () => {
  scheduler.dispose()
  vi.useRealTimers()
  await store.flush()
  rmSync(dir, { recursive: true, force: true })
})

function schedule(patch: Partial<ScheduleInput> = {}): void {
  scheduler.save({
    taskId: 'a',
    agent: 'claude',
    prompt: PROMPT,
    days: EVERY_DAY,
    time: '09:00',
    ...patch
  })
}

function outcomes(taskId = 'a'): string[] {
  const found = store.get().schedules.find((s) => s.taskId === taskId)
  return found ? found.runs.map(({ outcome }) => outcome).reverse() : []
}

function finish(sessionId: string, patch: Partial<Session> = { unread: true }): void {
  store.update((draft) => {
    const session = draft.sessions.find(({ id }) => id === sessionId)
    if (session) Object.assign(session, { status: 'idle' }, patch)
  })
}

it('starts a session with the prompt alone at the set day and time and notifies', async () => {
  schedule({ days: [new Date().getDay()] })
  await vi.advanceTimersByTimeAsync(HOUR - 1)
  expect(createSession).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(createSession).toHaveBeenCalledWith('a', 'claude', expect.anything())
  expect(enqueue).toHaveBeenCalledWith('run-1', {
    origin: 'user',
    text: PROMPT,
    startsTurn: true
  })
  expect(notified).toEqual([
    expect.objectContaining({
      type: 'scheduled',
      sessionId: 'run-1',
      title: t('schedules.startedTitle', { task: 'a' })
    })
  ])
  expect(store.get().schedules[0].runs[0]).toMatchObject({
    outcome: 'started',
    sessionId: 'run-1',
    at: new Date(2026, 11, 14, 9, 0).toISOString()
  })
})

it('pauses after 3 unopened runs, says why, and runs again once resumed', async () => {
  schedule()
  for (let run = 1; run <= MAX_MISSES; run++) {
    await vi.advanceTimersByTimeAsync(run === 1 ? HOUR : DAY)
    finish(`run-${run}`)
  }
  await vi.advanceTimersByTimeAsync(DAY)
  expect(createSession).toHaveBeenCalledTimes(MAX_MISSES)
  expect(store.get().schedules[0].pausedAt).toBe(new Date().toISOString())
  expect(notified.at(-1)).toMatchObject({
    type: 'scheduled',
    title: t('schedules.pausedTitle', { task: 'a' }),
    body: t('schedules.pausedBody', { count: MAX_MISSES })
  })
  await vi.advanceTimersByTimeAsync(DAY)
  expect(createSession).toHaveBeenCalledTimes(MAX_MISSES)
  expect(vi.getTimerCount()).toBe(0)

  scheduler.resume('a')
  expect(store.get().schedules[0].pausedAt).toBeNull()
  await vi.advanceTimersByTimeAsync(DAY)
  expect(createSession).toHaveBeenCalledTimes(MAX_MISSES + 1)
})

it('counts a failed start as a miss and an opened run as a fresh start', async () => {
  schedule()
  createSession.mockRejectedValueOnce(new Error('no start'))
  await vi.advanceTimersByTimeAsync(HOUR)
  await vi.advanceTimersByTimeAsync(DAY)
  finish('run-1', { unread: false })
  for (let day = 0; day < MAX_MISSES; day++) {
    await vi.advanceTimersByTimeAsync(DAY)
    finish(`run-${day + 2}`)
  }
  expect(outcomes()).toEqual(['failed', 'started', 'started', 'started', 'started'])
  expect(store.get().schedules[0].pausedAt).toBeNull()
  expect(failures).toEqual([new Error('no start')])
})

it('skips a run whose timer fires late after sleep, and never catches up after a wake', async () => {
  schedule()
  slept = LATE_MS + 1
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(createSession).not.toHaveBeenCalled()
  expect(outcomes()).toEqual(['missed'])

  slept = 0
  vi.setSystemTime(new Date(2026, 11, 15, 12, 0))
  power.emit('resume')
  await vi.advanceTimersByTimeAsync(0)
  expect(createSession).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(21 * HOUR)
  expect(createSession).toHaveBeenCalledTimes(1)
  expect(outcomes()).toEqual(['missed', 'started'])
})

it('skips a run that fell due while Moly was closed', async () => {
  schedule({ time: '07:00' })
  scheduler.dispose()
  vi.setSystemTime(new Date(2026, 11, 15, 8, 0))
  scheduler.start()
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(createSession).not.toHaveBeenCalled()
  expect(outcomes()).toEqual([])
})

it('skips a run while the last one is still working', async () => {
  schedule()
  await vi.advanceTimersByTimeAsync(HOUR)
  await vi.advanceTimersByTimeAsync(DAY)
  expect(createSession).toHaveBeenCalledTimes(1)
  expect(outcomes()).toEqual(['started', 'working'])
})

it('stops at the daily cap', async () => {
  schedule()
  for (let run = 1; run <= MAX_RUNS_PER_DAY; run++) {
    expect(await scheduler.runNow('a')).toBe('started')
    finish(`run-${run}`, { unread: false })
  }
  expect(await scheduler.runNow('a')).toBe('cap')
  expect(outcomes()).toHaveLength(MAX_RUNS_PER_DAY)
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(createSession).toHaveBeenCalledTimes(MAX_RUNS_PER_DAY)
  expect(outcomes().at(-1)).toBe('cap')
})

it('skips a run with no free account and tells the agent nothing', async () => {
  schedule()
  exhausted = Date.now() + DAY
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(createSession).not.toHaveBeenCalled()
  expect(enqueue).not.toHaveBeenCalled()
  expect(notified).toEqual([])
  expect(outcomes()).toEqual(['no-account'])
})

it('runs two schedules due at the same time', async () => {
  schedule()
  schedule({ taskId: 'b' })
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(createSession.mock.calls.map(([taskId]) => taskId)).toEqual(['a', 'b'])
})

it("refuses the orchestrator's worktree and drops a removed worktree's schedule", () => {
  expect(() => schedule({ taskId: 'home' })).toThrow(t('schedules.orchestratorWorktree'))
  schedule()
  removeTask('a')
  expect(store.get().schedules).toEqual([])
  expect(vi.getTimerCount()).toBe(0)
})

it('leaves no timer or wake listener behind once disposed', () => {
  schedule()
  scheduler.dispose()
  expect(vi.getTimerCount()).toBe(0)
  expect(power.listenerCount('resume')).toBe(0)
})

it('pauses at the third failed start, not a period later', async () => {
  schedule()
  createSession.mockRejectedValue(new Error('no start'))
  await vi.advanceTimersByTimeAsync(HOUR + 2 * DAY)
  expect(outcomes()).toEqual(['failed', 'failed', 'failed'])
  expect(store.get().schedules[0].pausedAt).toBe(new Date().toISOString())
  expect(notified.at(-1)?.title).toBe(t('schedules.pausedTitle', { task: 'a' }))
})

it('removes a session that never got its prompt', async () => {
  schedule()
  enqueue.mockRejectedValueOnce(new Error('no prompt'))
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(removeSession).toHaveBeenCalledWith('run-1')
  expect(store.get().schedules[0].runs[0]).toMatchObject({ outcome: 'failed', sessionId: null })
  expect(notified).toEqual([])
})

it('records nothing and arms no timer when disposed while a run starts', async () => {
  schedule()
  let release = (): void => {}
  enqueue.mockImplementationOnce(
    () => new Promise((resolve) => (release = () => resolve({ queued: false })))
  )
  await vi.advanceTimersByTimeAsync(HOUR)
  scheduler.dispose()
  release()
  await vi.advanceTimersByTimeAsync(0)
  expect(outcomes()).toEqual([])
  expect(notified).toEqual([])
  expect(vi.getTimerCount()).toBe(0)
})

it('still reports a failed start and removes its session when disposed meanwhile', async () => {
  schedule()
  let reject = (): void => {}
  enqueue.mockImplementationOnce(
    () => new Promise((_, fail) => (reject = () => fail(new Error('no prompt'))))
  )
  await vi.advanceTimersByTimeAsync(HOUR)
  scheduler.dispose()
  reject()
  await vi.advanceTimersByTimeAsync(0)
  expect(failures).toEqual([new Error('no prompt')])
  expect(removeSession).toHaveBeenCalledWith('run-1')
  expect(outcomes()).toEqual([])
  expect(notified).toEqual([])
})

it('keeps the time a schedule paused when a Run now fails while paused', async () => {
  schedule()
  createSession.mockRejectedValue(new Error('no start'))
  await vi.advanceTimersByTimeAsync(HOUR + 2 * DAY)
  const pausedAt = store.get().schedules[0].pausedAt
  const pauses = notified.length
  vi.advanceTimersByTime(HOUR)
  expect(await scheduler.runNow('a')).toBe('failed')
  expect(store.get().schedules[0].pausedAt).toBe(pausedAt)
  expect(notified).toHaveLength(pauses)
})

it('counts a run that stopped with an error as a miss, and one still working as neither', async () => {
  schedule()
  await vi.advanceTimersByTimeAsync(HOUR)
  finish('run-1', { status: 'error', unread: false })
  await vi.advanceTimersByTimeAsync(DAY)
  finish('run-2')
  store.update((draft) => {
    draft.sessions.push(sessionOf('busy', { taskId: 'a', status: 'running', unread: true }))
    draft.schedules[0].runs.unshift({
      at: new Date().toISOString(),
      outcome: 'started',
      sessionId: 'busy'
    })
  })
  expect(missesInARow(store.get().schedules[0], store.get().sessions)).toBe(2)
})
