import { expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import {
  boardPulls,
  fixAgent,
  fixPrompt,
  hidePull,
  pullHeadline,
  pullKey,
  pullRowLine,
  pullWait
} from '../../src/renderer/src/pull-requests'
import { t } from '../../src/renderer/src/strings/t'
import { worktreePull, type PullRequestsView } from '../../src/shared/pull-requests'
import { pullOf } from '../fixtures/pull-request'
import { sessionOf, taskOf } from '../fixtures/session'

it('finds the open pull request of a worktree by its branch, or its repository’s problem', () => {
  const open = pullOf()
  const view: PullRequestsView = {
    repositories: {
      shop: { kind: 'read', viewer: 'pat', pulls: [open] },
      blog: { kind: 'failed', problem: 'ghMissing', detail: null }
    },
    openers: {}
  }
  expect(worktreePull(view, 'shop', 'moly/checkout')).toEqual({
    kind: 'open',
    pull: open,
    viewer: 'pat'
  })
  expect(worktreePull(view, 'shop', 'moly/other')).toBeNull()
  expect(worktreePull(view, 'blog', 'moly/post')).toEqual({
    kind: 'failed',
    problem: 'ghMissing',
    detail: null
  })
  expect(worktreePull(view, 'notes', 'moly/x')).toBeNull()
})

it('sums a pull request in one line after its number', () => {
  expect(pullHeadline(pullOf({ checks: { state: 'failing', failed: 2 }, unresolved: 3 }))).toBe(
    '2 automatic checks failed · 3 comments to answer'
  )
  expect(pullHeadline(pullOf({ checks: { state: 'running', failed: 0 } }))).toBe(
    'automatic checks running'
  )
  expect(pullHeadline(pullOf({ conflict: true, review: 'changes-requested', unresolved: 1 }))).toBe(
    'all automatic checks passed · clashes with newer changes in main · changes requested · 1 comment to answer'
  )
  expect(pullHeadline(pullOf({ checks: { state: 'none', failed: 0 }, review: 'approved' }))).toBe(
    'approved'
  )
  expect(pullHeadline(pullOf({ checks: { state: 'none', failed: 0 } }))).toBe('')
})

it('asks the author to fix their own pull request when it clashes, has changes requested or failed checks', () => {
  expect(pullWait(pullOf({ conflict: true }), 'pat')).toEqual({
    kind: 'fix',
    reasons: ['conflict']
  })
  expect(
    pullWait(
      pullOf({ review: 'changes-requested', checks: { state: 'failing', failed: 1 } }),
      'Pat'
    )
  ).toEqual({ kind: 'fix', reasons: ['changes', 'checks'] })
})

it('waits for the author’s review of their own finished pull request, not while checks run or others review', () => {
  expect(pullWait(pullOf(), 'pat')).toEqual({ kind: 'review' })
  expect(
    pullWait(pullOf({ checks: { state: 'none', failed: 0 }, review: 'approved' }), 'pat')
  ).toEqual({
    kind: 'review'
  })
  expect(pullWait(pullOf({ checks: { state: 'running', failed: 0 } }), 'pat')).toBeNull()
  expect(pullWait(pullOf({ review: 'required' }), 'pat')).toBeNull()
  expect(pullWait(pullOf({ reviewers: ['sam'] }), 'pat')).toBeNull()
  expect(pullWait(pullOf({ draft: true, conflict: true }), 'pat')).toBeNull()
})

it('waits on the author for someone else’s pull request only when their review is requested', () => {
  const theirs = pullOf({ author: 'sam', conflict: true, checks: { state: 'failing', failed: 2 } })
  expect(pullWait(theirs, 'pat')).toBeNull()
  expect(pullWait({ ...theirs, reviewers: ['PAT'] }, 'pat')).toEqual({ kind: 'review' })
})

it('says what waits in the Needs you row', () => {
  expect(pullRowLine(pullOf(), { kind: 'review' })).toBe(
    'Waiting for your review · all automatic checks passed'
  )
  expect(
    pullRowLine(pullOf({ conflict: true, unresolved: 2 }), {
      kind: 'fix',
      reasons: ['conflict', 'changes']
    })
  ).toBe(
    'Can’t be merged: it clashes with newer changes in main · A reviewer asked for changes · 2 comments to answer'
  )
  expect(
    pullRowLine(pullOf({ checks: { state: 'failing', failed: 1 } }), {
      kind: 'fix',
      reasons: ['checks']
    })
  ).toBe('1 automatic check failed')
})

it('sends the fix to the agent that opened the pull request, else the most recent, never to a paused one', () => {
  const early = sessionOf('early', { taskId: 'shop', lastActiveAt: '2026-11-16T08:00:00Z' })
  const late = sessionOf('late', { taskId: 'shop', lastActiveAt: '2026-11-16T09:00:00Z' })
  const paused = { pausedUntil: '2026-11-16T12:00:00Z' }
  const helper = sessionOf('helper', {
    taskId: 'shop',
    lastActiveAt: '2026-11-16T10:00:00Z',
    spawnedBySessionId: 'late'
  })
  const elsewhere = sessionOf('elsewhere', { taskId: 'blog', lastActiveAt: '2026-11-16T11:00:00Z' })
  const all = [early, late, helper, elsewhere]
  expect(fixAgent(all, 'shop', 'early')).toEqual({ kind: 'ready', session: early })
  expect(fixAgent(all, 'shop', undefined)).toEqual({ kind: 'ready', session: late })
  expect(fixAgent([{ ...early, ...paused }, late], 'shop', 'early')).toEqual({
    kind: 'ready',
    session: late
  })
  expect(
    fixAgent(
      [
        { ...early, ...paused },
        { ...late, ...paused }
      ],
      'shop',
      undefined
    )
  ).toEqual({
    kind: 'paused'
  })
  expect(
    fixAgent([{ ...late, archivedAt: '2026-11-16T09:30:00Z' }, elsewhere], 'shop', undefined)
  ).toEqual({
    kind: 'none'
  })
})

it('keys a hidden row by pull request and state, so it returns when the state changes', () => {
  const fix = { kind: 'fix', reasons: ['conflict'] } as const
  const key = pullKey('shop', pullOf(), fix)
  expect(pullKey('shop', pullOf(), fix)).toBe(key)
  expect(pullKey('shop', pullOf(), { kind: 'fix', reasons: ['conflict', 'checks'] })).not.toBe(key)
  expect(pullKey('shop', pullOf({ head: 'b'.repeat(40) }), fix)).not.toBe(key)
  expect(pullKey('shop', pullOf(), { kind: 'review' })).not.toBe(key)
  expect(pullKey('blog', pullOf(), fix)).not.toBe(key)
})

it('drops hidden pull requests that are no longer open and older states, and keeps session results', () => {
  const fix = { kind: 'fix', reasons: ['conflict'] } as const
  const open = pullOf()
  const closed = pullOf({ number: 12 })
  const view: PullRequestsView = {
    repositories: {
      shop: { kind: 'read', viewer: 'pat', pulls: [open] },
      blog: { kind: 'failed', problem: 'failed', detail: 'offline' }
    },
    openers: {}
  }
  const hidden = [
    'session@2026-11-16T09:00:00Z',
    pullKey('shop', closed, fix),
    pullKey('blog', closed, fix),
    pullKey('shop', open, { kind: 'review' })
  ]
  expect(hidePull(hidden, pullKey('shop', open, fix), view)).toEqual([
    'session@2026-11-16T09:00:00Z',
    pullKey('blog', closed, fix),
    pullKey('shop', open, fix)
  ])
})

it('writes a fix prompt that names each problem and how to see it', () => {
  const prompt = fixPrompt(pullOf({ conflict: true }), ['conflict', 'changes', 'checks'])
  expect(prompt).toBe(
    t('prompts.fixPull', {
      number: 409,
      url: 'https://github.com/acme/shop/pull/409',
      problems: [
        t('prompts.fixPullConflict', { base: 'main' }),
        t('prompts.fixPullChanges', { number: 409 }),
        t('prompts.fixPullChecks', { number: 409 })
      ].join('\n')
    })
  )
  expect(prompt).not.toMatch(/account|switch|limit/i)
})

it('puts the pull requests that wait on the author in Needs you, without hidden ones', () => {
  const state = defaultState()
  const space = state.spaces[0]
  state.projects.push({
    id: 'shop',
    spaceId: space.id,
    name: 'Shop',
    slug: 'shop',
    repoPath: '/repos/shop',
    secrets: [],
    overrides: {}
  })
  state.tasks.push(
    taskOf('clash', { projectId: 'shop', title: 'Order export' }),
    taskOf('review', { projectId: 'shop', title: 'Remove roles' }),
    taskOf('running', { projectId: 'shop' }),
    taskOf('hidden', { projectId: 'shop' }),
    taskOf('none', { projectId: 'shop' })
  )
  const clash = pullOf({
    number: 1,
    branch: 'moly/clash',
    conflict: true,
    updatedAt: '2026-11-16T10:00:00Z'
  })
  const review = pullOf({ number: 2, branch: 'moly/review', updatedAt: '2026-11-16T09:00:00Z' })
  const running = pullOf({
    number: 3,
    branch: 'moly/running',
    checks: { state: 'running', failed: 0 }
  })
  const hidden = pullOf({ number: 4, branch: 'moly/hidden' })
  const view: PullRequestsView = {
    repositories: {
      shop: { kind: 'read', viewer: 'pat', pulls: [clash, review, running, hidden] }
    },
    openers: {}
  }
  const pulls = boardPulls(state, view, [pullKey('shop', hidden, { kind: 'review' })])
  expect(pulls.rows.map((row) => [row.taskId, row.title, row.wait])).toEqual([
    ['clash', 'Order export', { kind: 'fix', reasons: ['conflict'] }],
    ['review', 'Remove roles', { kind: 'review' }]
  ])
  expect(pulls.rows[1]).toMatchObject({
    space: { id: space.id, name: space.name },
    key: pullKey('shop', review, { kind: 'review' }),
    since: '2026-11-16T09:00:00Z'
  })
  expect(Object.keys(pulls.worktrees)).toEqual(['clash', 'review', 'running', 'hidden'])
})

it('leaves the pull requests of tasks the orchestrator leads out of Needs you, and keeps them on their worktree', () => {
  const state = defaultState()
  state.projects.push({
    id: 'shop',
    spaceId: state.spaces[0].id,
    name: 'Shop',
    slug: 'shop',
    repoPath: '/repos/shop',
    secrets: [],
    overrides: {}
  })
  state.tasks.push(taskOf('led', { projectId: 'shop', builderSessionId: 'builder' }))
  const failing = pullOf({ branch: 'moly/led', checks: { state: 'failing', failed: 1 } })
  const view: PullRequestsView = {
    repositories: { shop: { kind: 'read', viewer: 'pat', pulls: [failing] } },
    openers: {}
  }
  const pulls = boardPulls(state, view, [])
  expect(pulls.rows).toEqual([])
  expect(pulls.worktrees['led']).toMatchObject({ kind: 'open', pull: failing })
})
