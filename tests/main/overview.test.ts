import { expect, it } from 'vitest'
import { MolylabMcp, type MolylabContext } from '../../src/main/comms/molylab-mcp'
import {
  OVERVIEW_MAX_CHARS,
  spaceOverview,
  type OverviewLive,
  type WorktreeRow
} from '../../src/main/comms/overview'
import { registerSpaceTools } from '../../src/main/comms/space-tools'
import { defaultState } from '../../src/main/store'
import { en } from '../../src/renderer/src/strings/en'
import type { PullsSnapshot } from '../../src/shared/pull-requests'
import type { AppState, PermissionRequest as Request } from '../../src/shared/types'
import { pullOf } from '../fixtures/pull-request'
import { sessionOf, taskOf } from '../fixtures/session'

const ctx: MolylabContext = { callerSessionId: 'me', spaceId: 'home', linear: false, jira: false }
const noLive: OverviewLive = { quickReplies: {}, requests: [], errors: {}, liveActivities: {} }
const unread: PullsSnapshot = { view: { repositories: {}, openers: {} }, read: new Set() }
const page = { limit: 20 }

function stateWith(patch: (state: AppState) => void): AppState {
  const state = defaultState()
  state.projects = [
    {
      id: 'p',
      spaceId: 'home',
      name: 'Repo',
      slug: 'repo',
      repoPath: '/r',
      secrets: [],
      overrides: {}
    },
    {
      id: 'q',
      spaceId: 'away',
      name: 'Other',
      slug: 'other',
      repoPath: '/o',
      secrets: [],
      overrides: {}
    }
  ]
  patch(state)
  return state
}

function permission(sessionId: string, title: string): Request {
  return {
    type: 'permission-request',
    toolKind: null,
    requestId: `r-${sessionId}`,
    askedAt: '2026-12-10T10:00:00Z',
    sessionId,
    title,
    acpSessionId: 'acp',
    options: []
  }
}

it('reports each session’s state and why it waits, from state alone', () => {
  const state = stateWith((s) => {
    s.tasks = [
      taskOf('t', {
        projectId: 'p',
        branch: 'moly/checkout',
        ticket: { provider: 'linear', id: 'ENG-7', title: 'Checkout', url: 'https://l/ENG-7' }
      })
    ]
    s.sessions = [
      sessionOf('me', { taskId: 't', status: 'running', name: 'Builder' }),
      sessionOf('asks', { taskId: 't' }),
      sessionOf('questions', { taskId: 't' }),
      sessionOf('blocked', {
        taskId: 't',
        operatorWait: { count: 1, reason: 'Which base branch?', signalled: true }
      }),
      sessionOf('quit', { taskId: 't', quitWork: ['tests'] }),
      sessionOf('broke', { taskId: 't', status: 'error' }),
      sessionOf('finished', { taskId: 't' }),
      sessionOf('shelved', { taskId: 't', archivedAt: '2026-12-01T00:00:00Z' }),
      sessionOf('old', { taskId: 't', supersededBy: 'finished' }),
      sessionOf('leaving', { taskId: 't', removing: true })
    ]
  })
  const live: OverviewLive = {
    ...noLive,
    requests: [permission('asks', 'Run npm test')],
    quickReplies: {
      questions: {
        id: 'q1',
        question: 'Keep the old API?',
        replies: [],
        kind: 'native',
        loading: false,
        multiple: false,
        secret: false
      }
    },
    errors: { broke: 'Command failed: exit 1' }
  }
  const pulls: PullsSnapshot = {
    view: {
      repositories: {
        p: {
          kind: 'read',
          viewer: 'pat',
          pulls: [pullOf({ checks: { state: 'failing', failed: 2 }, conflict: true })]
        }
      },
      openers: {}
    },
    read: new Set(['p'])
  }
  const overview = spaceOverview(state, live, pulls, ctx, page)
  expect(spaceOverview(state, live, pulls, ctx, page)).toEqual(overview)
  const [row] = overview.worktrees
  expect(row.ticket).toEqual({ key: 'ENG-7', title: 'Checkout', url: 'https://l/ENG-7' })
  expect(row.pullRequest).toMatchObject({
    state: 'open',
    number: 409,
    checks: 'failing',
    failedChecks: 2,
    conflict: true,
    review: null
  })
  expect(row.sessions.map(({ id, state, why, you }) => ({ id, state, why, you }))).toEqual([
    { id: 'me', state: 'working', why: undefined, you: true },
    {
      id: 'asks',
      state: 'waiting',
      why: 'Waits for a person to approve: Run npm test',
      you: undefined
    },
    { id: 'questions', state: 'waiting', why: 'Asks a person: Keep the old API?', you: undefined },
    {
      id: 'blocked',
      state: 'waiting',
      why: 'Waits for a person: Which base branch?',
      you: undefined
    },
    { id: 'quit', state: 'waiting', why: en.comms.overview.quit, you: undefined },
    {
      id: 'broke',
      state: 'failed',
      why: 'Stopped on an error: Command failed: exit 1',
      you: undefined
    },
    { id: 'finished', state: 'done', why: undefined, you: undefined },
    { id: 'shelved', state: 'done', why: undefined, you: undefined }
  ])
  expect(overview.next).toBeUndefined()
})

it('says a pull request was not read yet rather than none', () => {
  const state = stateWith((s) => {
    s.tasks = [taskOf('t', { projectId: 'p' })]
  })
  expect(spaceOverview(state, noLive, unread, ctx, page).worktrees[0].pullRequest).toEqual({
    state: 'notReadYet'
  })
  const read = { ...unread, read: new Set(['p']) }
  expect(spaceOverview(state, noLive, read, ctx, page).worktrees[0].pullRequest).toEqual({
    state: 'none'
  })
})

it('shows a pause for a limit or an account only as waiting for Moly', () => {
  const state = stateWith((s) => {
    s.tasks = [taskOf('t', { projectId: 'p' })]
    s.sessions = [
      sessionOf('paused', { taskId: 't', pausedUntil: '2026-12-10T12:00:00Z' }),
      sessionOf('limited', {
        taskId: 't',
        status: 'error',
        limitHit: {
          limitId: 'claude',
          at: '2030-01-01T00:00:00.000Z',
          window: null,
          resetsAt: '2026-12-10T12:00:00Z',
          estimated: false,
          error: 'Claude usage limit reached'
        }
      }),
      sessionOf('signin', { taskId: 't', signInWait: { accountId: 'work' } }),
      sessionOf('switching', { taskId: 't', status: 'running' }),
      sessionOf('queued', { taskId: 't', status: 'queued' }),
      sessionOf('stale', { taskId: 't', status: 'error' }),
      sessionOf('mailed', { taskId: 't', status: 'error' })
    ]
  })
  const live: OverviewLive = {
    ...noLive,
    liveActivities: { switching: { switchingAccount: 'Work account' } },
    errors: {
      limited: 'Claude usage limit reached for account work@example.com',
      stale: 'Not logged in · Please run /login',
      mailed: 'Request refused for pat@example.com'
    }
  }
  const { worktrees } = spaceOverview(state, live, unread, ctx, page)
  expect(worktrees[0].sessions.map(({ state, why }) => [state, why])).toEqual([
    ...Array(5).fill(['waiting', en.comms.overview.moly]),
    ['failed', en.comms.overview.failedBare],
    ['failed', en.comms.overview.failedBare]
  ])
  expect(worktrees[0].sessions.map(({ why }) => why).join(' ')).not.toMatch(
    /account|limit|usage|log|@/i
  )
})

it('names the caller’s space and never lists another space', () => {
  const state = stateWith((s) => {
    s.spaces = [{ ...s.spaces[0], id: 'home', name: 'Work' }]
    s.tasks = [taskOf('mine', { projectId: 'p' }), taskOf('theirs', { projectId: 'q' })]
    s.sessions = [sessionOf('a', { taskId: 'mine' }), sessionOf('b', { taskId: 'theirs' })]
  })
  const { space, worktrees } = spaceOverview(state, noLive, unread, ctx, page)
  expect(space).toEqual({ id: 'home', name: 'Work' })
  expect(worktrees.map(({ id }) => id)).toEqual(['mine'])
  expect(worktrees[0].sessions.map(({ id }) => id)).toEqual(['a'])
})

it('cuts a long answer and continues it from the cursor', () => {
  const state = stateWith((s) => {
    s.tasks = Array.from({ length: 60 }, (_, i) =>
      taskOf(`t${i}`, { projectId: 'p', title: 'x'.repeat(500) })
    )
    s.sessions = s.tasks.flatMap(({ id }) =>
      Array.from({ length: 15 }, (_, j) => sessionOf(`${id}-${j}`, { taskId: id }))
    )
  })
  const seen: WorktreeRow[] = []
  let cursor: string | undefined
  do {
    const result = spaceOverview(state, noLive, unread, ctx, { cursor, limit: 50 })
    expect(JSON.stringify(result.worktrees).length).toBeLessThanOrEqual(OVERVIEW_MAX_CHARS)
    seen.push(...result.worktrees)
    cursor = result.next
  } while (cursor)
  expect(seen.map(({ id }) => id)).toEqual(state.tasks.map(({ id }) => id))
  expect(seen[0].title.length).toBe(120)
  expect(seen[0].sessions).toHaveLength(12)
  expect(seen[0].moreSessions).toBe(3)
  expect(() => spaceOverview(state, noLive, unread, ctx, { cursor: 'nonsense', limit: 5 })).toThrow(
    en.comms.overview.badCursor
  )
})

it('lists live sessions before archived ones, so the cap never hides them', () => {
  const state = stateWith((s) => {
    s.tasks = [taskOf('t', { projectId: 'p' })]
    s.sessions = [
      ...Array.from({ length: 12 }, (_, i) =>
        sessionOf(`old${i}`, { taskId: 't', archivedAt: '2026-12-01T00:00:00Z' })
      ),
      sessionOf('live', { taskId: 't', status: 'running' })
    ]
  })
  const [row] = spaceOverview(state, noLive, unread, ctx, page).worktrees
  expect(row.sessions[0]).toMatchObject({ id: 'live', state: 'working' })
  expect(row.moreSessions).toBe(1)
})

it('registers the lookup and keeps space tools unavailable to checker sessions', async () => {
  const state = stateWith((s) => {
    s.tasks = [
      taskOf('t', {
        projectId: 'p',
        ticket: {
          provider: 'linear',
          id: 'ENG-7',
          title: 'Checkout',
          url: 'https://linear.app/team/issue/ENG-7'
        }
      })
    ]
    s.sessions = [
      sessionOf('me', { taskId: 't' }),
      sessionOf('checker', {
        taskId: 't',
        checker: { chain: 'c', item: 'W1', step: 'review', reminders: 0 }
      })
    ]
  })
  const mcp = new MolylabMcp({
    server: { port: 0, route: () => {} },
    store: { get: () => state },
    sessions: { transcriptSnapshot: () => [] }
  })
  registerSpaceTools(mcp, {
    store: { get: () => state },
    attention: {
      getPendingAttention: () => ({
        ...noLive,
        spaceSwitchOffers: {},
        steering: {},
        runningPolicies: {}
      })
    },
    pulls: () => unread
  })
  const names = (id: string): string[] =>
    mcp.commands.visible({ ...ctx, callerSessionId: id }).map(({ name }) => name)
  expect(names('me')).toContain('overview')
  expect(names('me')).toContain('find_by_ref')
  expect(names('checker')).not.toContain('overview')
  expect(names('checker')).not.toContain('find_by_ref')
  expect(await mcp.commands.dispatch(ctx, 'find_by_ref', { ref: 'eng-7' })).toMatchObject({
    kind: 'done',
    value: { worktrees: [{ id: 't' }] }
  })
  expect(
    await mcp.commands.dispatch({ ...ctx, callerSessionId: 'checker' }, 'find_by_ref', {
      ref: 'ENG-7'
    })
  ).toEqual({ kind: 'unavailable' })
})
