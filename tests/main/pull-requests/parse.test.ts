import { expect, it } from 'vitest'
import { parsePulls, pullProblem } from '../../../src/main/pull-requests/parse'

type Context =
  | { __typename: 'CheckRun'; status: string; conclusion: string | null }
  | {
      __typename: 'StatusContext'
      state: string
    }

function node(o: Record<string, unknown> = {}, contexts: Context[] | null = []): unknown {
  return {
    number: 409,
    url: 'https://github.com/acme/shop/pull/409',
    updatedAt: '2026-11-16T09:00:00Z',
    isDraft: false,
    isCrossRepository: false,
    headRefName: 'moly/checkout',
    headRefOid: 'a'.repeat(40),
    baseRefName: 'main',
    mergeable: 'MERGEABLE',
    reviewDecision: null,
    author: { login: 'pat' },
    reviewRequests: { nodes: [{ requestedReviewer: { login: 'sam' } }, { requestedReviewer: {} }] },
    reviewThreads: { nodes: [{ isResolved: false }, { isResolved: true }, { isResolved: false }] },
    commits: {
      nodes: [{ commit: { statusCheckRollup: contexts && { contexts: { nodes: contexts } } } }]
    },
    ...o
  }
}

function output(...nodes: unknown[]): string {
  return JSON.stringify({
    data: { viewer: { login: 'pat' }, repository: { pullRequests: { nodes } } }
  })
}

it('reads the number, branch, review, conflict, comments to answer and requested reviewers', () => {
  const read = parsePulls(
    output(node({ reviewDecision: 'CHANGES_REQUESTED', mergeable: 'CONFLICTING' }))
  )
  expect(read).toEqual({
    viewer: 'pat',
    pulls: [
      {
        number: 409,
        url: 'https://github.com/acme/shop/pull/409',
        branch: 'moly/checkout',
        base: 'main',
        head: 'a'.repeat(40),
        author: 'pat',
        draft: false,
        updatedAt: '2026-11-16T09:00:00Z',
        checks: { state: 'none', failed: 0 },
        review: 'changes-requested',
        conflict: true,
        unresolved: 2,
        reviewers: ['sam']
      }
    ]
  })
})

it('sums the automatic checks: failed with a count, else running, else passed', () => {
  const run = (status: string, conclusion: string | null = null): Context => ({
    __typename: 'CheckRun',
    status,
    conclusion
  })
  const status = (state: string): Context => ({ __typename: 'StatusContext', state })
  const checks = (contexts: Context[] | null): unknown =>
    parsePulls(output(node({}, contexts))).pulls[0]?.checks
  expect(checks(null)).toEqual({ state: 'none', failed: 0 })
  expect(
    checks([run('COMPLETED', 'SUCCESS'), run('COMPLETED', 'SKIPPED'), status('SUCCESS')])
  ).toEqual({
    state: 'passing',
    failed: 0
  })
  expect(checks([run('COMPLETED', 'SUCCESS'), run('IN_PROGRESS'), status('PENDING')])).toEqual({
    state: 'running',
    failed: 0
  })
  expect(
    checks([
      run('COMPLETED', 'FAILURE'),
      run('IN_PROGRESS'),
      status('ERROR'),
      run('COMPLETED', 'TIMED_OUT')
    ])
  ).toEqual({ state: 'failing', failed: 3 })
})

it('leaves out pull requests from forks, which only share a branch name', () => {
  expect(parsePulls(output(node({ isCrossRepository: true }))).pulls).toEqual([])
})

it('reads a deleted author and an unknown merge state as no conflict', () => {
  const [pull] = parsePulls(output(node({ author: null, mergeable: 'UNKNOWN' }))).pulls
  expect(pull).toMatchObject({ author: '', conflict: false })
})

it('rejects output that is not the expected shape', () => {
  expect(() => parsePulls('not json')).toThrow()
  expect(() => parsePulls(JSON.stringify({ data: { repository: null } }))).toThrow()
})

it('tells a missing gh and a sign-in problem from any other failure', () => {
  const failure = (stderr: string, code?: string): unknown =>
    pullProblem(Object.assign(new Error('Command failed'), { stderr, code }))
  expect(failure('', 'ENOENT')).toEqual({ problem: 'ghMissing', detail: null })
  expect(failure('HTTP 401: Bad credentials (https://api.github.com/graphql)')).toEqual({
    problem: 'signedOut',
    detail: null
  })
  expect(failure('To get started with GitHub CLI, please run:  gh auth login')).toEqual({
    problem: 'signedOut',
    detail: null
  })
  expect(failure('\nerror connecting to api.github.com\ncheck your internet connection\n')).toEqual(
    {
      problem: 'failed',
      detail: 'error connecting to api.github.com'
    }
  )
  expect(pullProblem(new Error('spawn timeout'))).toEqual({
    problem: 'failed',
    detail: 'spawn timeout'
  })
})
