import { expect, it } from 'vitest'
import { findByRef } from '../../src/main/comms/find-by-ref'
import type { MolylabContext } from '../../src/main/comms/molylab-mcp'
import { spaceOverview, type OverviewLive } from '../../src/main/comms/overview'
import { defaultState } from '../../src/main/store'
import { en } from '../../src/renderer/src/strings/en'
import type { AppState } from '../../src/shared/types'
import type { PullsSnapshot } from '../../src/shared/pull-requests'
import { pullOf } from '../fixtures/pull-request'
import { sessionOf, taskOf } from '../fixtures/session'

const ctx: MolylabContext = { callerSessionId: 'me', spaceId: 'home', linear: false, jira: false }
const live: OverviewLive = { quickReplies: {}, requests: [], errors: {}, liveActivities: {} }

function fixture(): { state: AppState; pulls: PullsSnapshot } {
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
  const ticket = {
    provider: 'linear' as const,
    id: 'ENG-123',
    title: 'Checkout',
    url: 'https://linear.app/team/issue/ENG-123/checkout'
  }
  state.tasks = [
    taskOf('mine', { projectId: 'p', branch: 'moly/checkout', ticket }),
    taskOf('theirs', { projectId: 'q', branch: 'moly/checkout', ticket }),
    taskOf('manual', { projectId: 'p', title: 'ENG-123', branch: 'manual' }),
    taskOf('github', {
      projectId: 'p',
      branch: 'issue',
      ticket: {
        provider: 'github',
        id: '#123',
        title: 'Issue',
        url: 'https://github.com/acme/shop/issues/123'
      }
    })
  ]
  state.sessions = [
    sessionOf('me', { taskId: 'mine', pausedUntil: '2026-12-10T12:00:00Z' }),
    sessionOf('secret', { taskId: 'theirs' })
  ]
  const pulls: PullsSnapshot = {
    view: {
      repositories: {
        p: {
          kind: 'read',
          viewer: 'pat',
          pulls: [
            pullOf(),
            pullOf({ number: 7, url: 'https://github.com/acme/shop/pull/7', branch: 'no-worktree' })
          ]
        },
        q: {
          kind: 'read',
          viewer: 'pat',
          pulls: [pullOf(), pullOf({ number: 8, url: 'https://github.com/acme/shop/pull/8' })]
        }
      },
      openers: {}
    },
    read: new Set(['p', 'q'])
  }
  return { state, pulls }
}

it.each([
  'ENG-123',
  ' eng-123 ',
  'https://linear.app/team/issue/eng-123/checkout?x=1#comment',
  'https://linear.app/team/issue/ENG-123',
  'https://github.com/acme/shop/pull/409',
  'https://github.com/ACME/SHOP/pull/409/files?diff=split#file',
  'https://github.com/acme/shop/pull/409/'
])('finds the same scoped overview row for %s', (ref) => {
  const { state, pulls } = fixture()
  const overview = spaceOverview(state, live, pulls, ctx, { limit: 20 })
  expect(findByRef(state, live, pulls, ctx, ref)).toEqual({ worktrees: [overview.worktrees[0]] })
  expect(overview.worktrees[0].sessions).toEqual([
    expect.objectContaining({ id: 'me', state: 'waiting', why: en.comms.overview.moly })
  ])
})

it('finds GitHub issues by repository and number, including URL variants', () => {
  const { state, pulls } = fixture()
  expect(
    findByRef(
      state,
      live,
      pulls,
      ctx,
      'https://github.com/ACME/shop/issues/123/?x=1'
    ).worktrees.map(({ id }) => id)
  ).toEqual(['github'])
  expect(
    findByRef(state, live, pulls, ctx, 'https://github.com/other/shop/issues/123').worktrees
  ).toEqual([])
})

it.each([
  'ENG-999',
  'https://github.com/acme/shop/pull/7',
  'https://github.com/acme/shop/pull/8',
  'https://github.com/acme/shop/issues/409',
  'https://evil.test/team/issue/ENG-123',
  'https://github.com.evil.test/acme/shop/pull/409',
  'https://linear.app/team/issue/ENG-123bad',
  'not a reference',
  ''
])('returns a plain not-found result for %s', (ref) => {
  const { state, pulls } = fixture()
  expect(findByRef(state, live, pulls, ctx, ref)).toEqual({
    worktrees: [],
    message: en.comms.findByRef.notFound
  })
})

it('finds every linked task without matching goal titles or branch names', () => {
  const { state, pulls } = fixture()
  state.tasks.push(taskOf('second', { projectId: 'p', ticket: state.tasks[0].ticket }))
  expect(findByRef(state, live, pulls, ctx, 'ENG-123').worktrees.map(({ id }) => id)).toEqual([
    'mine',
    'second'
  ])
})

it('reports incomplete results for unread or failed pull snapshots', () => {
  const { state } = fixture()
  const snapshots: PullsSnapshot['view']['repositories'][] = [
    {},
    { p: { kind: 'failed' as const, problem: 'failed' as const, detail: 'error' } }
  ]
  for (const repositories of snapshots) {
    expect(
      findByRef(
        state,
        live,
        { view: { repositories, openers: {} }, read: new Set() },
        ctx,
        'https://github.com/acme/shop/pull/409'
      )
    ).toEqual({ worktrees: [], message: en.comms.findByRef.incomplete })
  }
})

it('reports known absence after a successful read, and ignores unavailable projects in other spaces', () => {
  const { state } = fixture()
  const pulls: PullsSnapshot = { view: { repositories: {}, openers: {} }, read: new Set(['p']) }
  expect(findByRef(state, live, pulls, ctx, 'https://github.com/acme/shop/pull/409')).toEqual({
    worktrees: [],
    message: en.comms.findByRef.notFound
  })
})

it('keeps known matches while warning that another in-space project is unread', () => {
  const { state, pulls } = fixture()
  state.projects[1].spaceId = 'home'
  delete pulls.view.repositories.q
  pulls.read = new Set(['p'])
  expect(findByRef(state, live, pulls, ctx, 'https://github.com/acme/shop/pull/409')).toMatchObject(
    {
      worktrees: [{ id: 'mine' }],
      message: en.comms.findByRef.incomplete
    }
  )
})
