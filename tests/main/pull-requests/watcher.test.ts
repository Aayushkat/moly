import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../../src/main/store'
import {
  BACKGROUND_MS,
  FOCUSED_MS,
  nextReadDelay,
  PullRequestWatcher,
  TURN_GAP_MS
} from '../../../src/main/pull-requests/watcher'
import type { PullRequestsView, RepositoryPulls } from '../../../src/shared/pull-requests'
import type { AppState } from '../../../src/shared/types'
import { pullOf } from '../../fixtures/pull-request'
import { sessionOf, taskOf } from '../../fixtures/session'

function state(): AppState {
  const base = defaultState()
  base.projects.push({
    id: 'shop',
    spaceId: base.spaces[0].id,
    name: 'Shop',
    slug: 'shop',
    repoPath: '/repos/shop',
    secrets: [],
    overrides: {}
  })
  base.tasks.push(taskOf('task', { projectId: 'shop', branch: 'moly/checkout' }))
  base.sessions.push(
    sessionOf('session', { taskId: 'task' }),
    sessionOf('other', { taskId: 'task' })
  )
  return base
}

let followed: string[] = []

function setup(answers: (RepositoryPulls | null)[]): {
  watcher: PullRequestWatcher
  read: ReturnType<typeof vi.fn>
  views: PullRequestsView[]
  focus: (value: boolean) => void
  app: AppState
} {
  const app = state()
  let focused = true
  followed = []
  const read = vi.fn(async () => answers.shift() ?? null)
  const views: PullRequestsView[] = []
  const watcher = new PullRequestWatcher({
    state: () => app,
    read,
    focused: () => focused,
    followed: () => followed,
    emit: (view) => views.push(view)
  })
  return {
    watcher,
    read,
    views,
    app,
    focus: (value) => {
      focused = value
      watcher.focusChanged()
    }
  }
}

const OPEN: RepositoryPulls = { kind: 'read', viewer: 'pat', pulls: [pullOf()] }
const OTHER: RepositoryPulls = {
  kind: 'read',
  viewer: 'pat',
  pulls: [pullOf({ branch: 'someone/else' })]
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('waits a minute while focused and five minutes otherwise, and not at all with nothing open', () => {
  const delay = (o: { open: boolean; focused: boolean; sinceRead: number }): number | null =>
    nextReadDelay({ ...o, wanted: false })
  expect(delay({ open: false, focused: true, sinceRead: 0 })).toBeNull()
  expect(delay({ open: true, focused: true, sinceRead: 0 })).toBe(FOCUSED_MS)
  expect(delay({ open: true, focused: false, sinceRead: 0 })).toBe(BACKGROUND_MS)
  expect(delay({ open: true, focused: true, sinceRead: FOCUSED_MS + 5 })).toBe(0)
})

it('reads for an ended turn no sooner than the turn gap after the last read', () => {
  expect(nextReadDelay({ open: false, focused: false, wanted: true, sinceRead: 5_000 })).toBe(
    TURN_GAP_MS - 5_000
  )
  expect(nextReadDelay({ open: true, focused: true, wanted: true, sinceRead: TURN_GAP_MS })).toBe(0)
})

it('reads each repository with worktrees once at start and publishes what it read', async () => {
  const { watcher, read, views } = setup([OPEN])
  watcher.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(read).toHaveBeenCalledTimes(1)
  expect(views.at(-1)?.repositories).toEqual({ shop: OPEN })
  watcher.dispose()
})

it('polls while a worktree has an open pull request and stops once it is merged or closed', async () => {
  const { watcher, read, focus } = setup([OPEN, OPEN, OTHER])
  watcher.start()
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(FOCUSED_MS)
  expect(read).toHaveBeenCalledTimes(2)
  focus(false)
  await vi.advanceTimersByTimeAsync(FOCUSED_MS)
  expect(read).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(BACKGROUND_MS - FOCUSED_MS)
  expect(read).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(BACKGROUND_MS * 3)
  expect(read).toHaveBeenCalledTimes(3)
  expect(vi.getTimerCount()).toBe(0)
  watcher.dispose()
})

it('keeps polling while a pull request Moly follows is open, though no worktree has its branch', async () => {
  const sent: RepositoryPulls = {
    kind: 'read',
    viewer: 'pat',
    pulls: [pullOf({ branch: 'ready-to-send-abc' })]
  }
  const { watcher, read } = setup([sent, sent])
  followed = ['ready-to-send-abc']
  watcher.start()
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(FOCUSED_MS)
  expect(read).toHaveBeenCalledTimes(2)
  watcher.dispose()
})

it('keeps polling through a failed read of an open pull request', async () => {
  const failed: RepositoryPulls = { kind: 'failed', problem: 'failed', detail: 'offline' }
  const { watcher, read, views } = setup([OPEN, failed, OPEN])
  watcher.start()
  await vi.advanceTimersByTimeAsync(FOCUSED_MS)
  expect(views.at(-1)?.repositories['shop']).toEqual(failed)
  await vi.advanceTimersByTimeAsync(FOCUSED_MS)
  expect(read).toHaveBeenCalledTimes(3)
  watcher.dispose()
})

it('reads again when a turn ends, and on focus once the last read is a minute old', async () => {
  const { watcher, read, focus } = setup([OTHER, OTHER, OTHER])
  watcher.start()
  await vi.advanceTimersByTimeAsync(0)
  watcher.turnEnded('session')
  await vi.advanceTimersByTimeAsync(TURN_GAP_MS)
  expect(read).toHaveBeenCalledTimes(2)
  focus(false)
  focus(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(read).toHaveBeenCalledTimes(2)
  focus(false)
  await vi.advanceTimersByTimeAsync(FOCUSED_MS)
  focus(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(read).toHaveBeenCalledTimes(3)
  watcher.dispose()
})

it('reads once for many turn ends close together', async () => {
  const { watcher, read } = setup([OTHER, OTHER, OTHER])
  watcher.start()
  await vi.advanceTimersByTimeAsync(0)
  for (let turn = 0; turn < 5; turn++) {
    watcher.turnEnded(turn % 2 ? 'session' : 'other')
    await vi.advanceTimersByTimeAsync(1_000)
  }
  expect(read).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(TURN_GAP_MS)
  expect(read).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(BACKGROUND_MS)
  expect(read).toHaveBeenCalledTimes(2)
  watcher.dispose()
})

it('reads again after a running read when a turn ends during it', async () => {
  const { watcher, read, views } = setup([])
  let answer: (pulls: RepositoryPulls) => void = () => {}
  read.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
  read.mockImplementationOnce(async () => OPEN)
  watcher.start()
  await vi.advanceTimersByTimeAsync(0)
  watcher.turnEnded('session')
  answer(OTHER)
  await vi.advanceTimersByTimeAsync(TURN_GAP_MS)
  expect(read).toHaveBeenCalledTimes(2)
  expect(views.at(-1)?.repositories).toEqual({ shop: OPEN })
  watcher.dispose()
})

it('reads at once when asked after a push, and once more after a read that was already running', async () => {
  const { watcher, read } = setup([OTHER, OTHER, OTHER])
  watcher.start()
  await vi.advanceTimersByTimeAsync(0)
  watcher.readNow('shop')
  await vi.advanceTimersByTimeAsync(0)
  expect(read).toHaveBeenCalledTimes(2)

  let answer: (pulls: RepositoryPulls) => void = () => {}
  read.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
  watcher.readNow('shop')
  watcher.readNow('shop')
  expect(read).toHaveBeenCalledTimes(3)
  answer(OTHER)
  await vi.advanceTimersByTimeAsync(TURN_GAP_MS)
  expect(read).toHaveBeenCalledTimes(4)
  watcher.dispose()
})

it('remembers which session opened a pull request in its worktree', () => {
  const { watcher, views } = setup([])
  watcher.toolCalled('session', { command: 'gh pr view 7' })
  expect(views).toHaveLength(0)
  watcher.toolCalled('session', { command: 'git push -u origin HEAD && gh pr create --fill' })
  watcher.toolCalled('session', { command: ['bash', '-lc', 'gh pr create --fill'] })
  expect(views.at(-1)?.openers).toEqual({ task: 'session' })
  expect(views).toHaveLength(1)
})

it('clears its timers on dispose and reads nothing after', async () => {
  const { watcher, read } = setup([OPEN])
  watcher.start()
  await vi.advanceTimersByTimeAsync(0)
  watcher.dispose()
  expect(vi.getTimerCount()).toBe(0)
  watcher.turnEnded('session')
  await vi.advanceTimersByTimeAsync(BACKGROUND_MS)
  expect(read).toHaveBeenCalledTimes(1)
})

it('tells a project never read from one read with no pull request', async () => {
  const { watcher } = setup([null])
  expect(watcher.current().read.has('shop')).toBe(false)
  watcher.start()
  await vi.waitFor(() => expect(watcher.current().read.has('shop')).toBe(true))
  expect(watcher.current().view.repositories).toEqual({})
  watcher.dispose()
})
