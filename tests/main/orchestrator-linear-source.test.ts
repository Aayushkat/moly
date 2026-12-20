import { beforeEach, describe, expect, it } from 'vitest'
import { linearSource, linearTrouble } from '../../src/main/orchestrator/linear-source'
import { LinearKeyRejected, LinearUnavailable } from '../../src/main/linear/api'
import { defaultState } from '../../src/main/store'
import { t } from '../../src/renderer/src/strings/t'
import type { AppState } from '../../src/shared/types'

interface Call {
  op: string
  variables: Record<string, unknown>
}

let state: AppState
let calls: Call[]
let replies: Record<string, unknown>

const fetchImpl: typeof fetch = async (_url, init) => {
  const { query, variables } = JSON.parse(String(init?.body)) as {
    query: string
    variables: Record<string, unknown>
  }
  const op = /(?:query|mutation) (\w+)/.exec(query)?.[1] ?? ''
  calls.push({ op, variables })
  return new Response(JSON.stringify({ data: replies[op] }))
}

const source = (): ReturnType<typeof linearSource> =>
  linearSource({ state: () => state, readSecret: async () => 'key', fetchImpl })

beforeEach(() => {
  state = defaultState()
  state.linearAccounts.push({
    id: 'linear',
    label: 'Work',
    email: null,
    secretRef: 'ref',
    createdAt: ''
  })
  state.spaces[0].identity.linearAccountId = 'linear'
  state.projects.push({
    id: 'p',
    spaceId: state.spaces[0].id,
    name: 'Repo',
    slug: 'repo',
    repoPath: '/repo',
    secrets: [],
    overrides: {}
  })
  calls = []
  replies = {}
})

describe('readyIssues', () => {
  it('asks for open issues with the label, and returns them with their children', async () => {
    const node = (identifier: string): object => ({
      identifier,
      title: `Title ${identifier}`,
      url: `u/${identifier}`,
      state: { name: 'Todo', type: 'unstarted' }
    })
    replies['ReadyIssues'] = {
      issues: { nodes: [{ ...node('M-1'), children: { nodes: [node('M-2')] } }] }
    }
    expect(await source().readyIssues('p', 'Ready for agents')).toEqual([
      {
        id: 'M-1',
        title: 'Title M-1',
        url: 'u/M-1',
        status: { name: 'Todo', type: 'unstarted' },
        children: [
          {
            id: 'M-2',
            title: 'Title M-2',
            url: 'u/M-2',
            status: { name: 'Todo', type: 'unstarted' }
          }
        ]
      }
    ])
    expect(calls[0].variables['filter']).toEqual({
      labels: { some: { name: { eqIgnoreCase: 'Ready for agents' } } },
      state: { type: { nin: ['completed', 'canceled'] } }
    })
  })

  it('uses the label the author picked', async () => {
    replies['ReadyIssues'] = { issues: { nodes: [] } }
    await source().readyIssues('p', 'Agents ok')
    expect(calls[0].variables['filter']).toMatchObject({
      labels: { some: { name: { eqIgnoreCase: 'Agents ok' } } }
    })
  })

  it('reads nothing, and asks nothing, when the space has no Linear connection', async () => {
    state.spaces[0].identity.linearAccountId = null
    expect(await source().readyIssues('p', 'Ready for agents')).toBeNull()
    expect(calls).toEqual([])
  })
})

describe('moveIssue', () => {
  beforeEach(() => {
    replies['TeamStates'] = {
      issue: {
        team: {
          states: {
            nodes: [
              { id: 's1', name: 'In Progress', type: 'started' },
              { id: 's2', name: 'Done', type: 'completed' }
            ]
          }
        }
      }
    }
    replies['MoveIssue'] = { issueUpdate: { success: true } }
    replies['Comment'] = { commentCreate: { comment: { id: 'c', url: 'u' } } }
  })

  it('moves the issue to the status of the stage and leaves a comment', async () => {
    await source().moveIssue('p', 'M-1', 'merged', 'Dark theme')
    expect(calls.map(({ op }) => op)).toEqual(['TeamStates', 'MoveIssue', 'Comment'])
    expect(calls[1].variables).toEqual({ id: 'M-1', stateId: 's2' })
    expect(calls[2].variables).toMatchObject({
      input: {
        issueId: 'M-1',
        body: t('orchestrator.linear.comment.merged', { title: 'Dark theme' })
      }
    })
  })

  it('leaves the comment it is given instead of the stage comment', async () => {
    await source().moveIssue('p', 'M-1', 'merged', 'Dark theme', 'Closed without code changes.')
    expect(calls[2].variables).toMatchObject({
      input: { issueId: 'M-1', body: 'Closed without code changes.' }
    })
  })

  it('says so, and leaves no comment, when Linear does not move the issue', async () => {
    replies['MoveIssue'] = { issueUpdate: { success: false } }
    await expect(source().moveIssue('p', 'M-1', 'merged', 'Dark theme')).rejects.toThrow(
      t('orchestrator.linear.notMoved', { id: 'M-1' })
    )
    expect(calls.map(({ op }) => op)).toEqual(['TeamStates', 'MoveIssue'])
  })

  it('only comments when the team has no status for the stage', async () => {
    await source().moveIssue('p', 'M-1', 'ready', 'Dark theme')
    expect(calls.map(({ op }) => op)).toEqual(['TeamStates', 'Comment'])
  })
})

describe('linearTrouble', () => {
  it('says offline, signed out, or what failed, in one line', () => {
    expect(linearTrouble(new LinearUnavailable())).toBe(t('orchestrator.linear.offline'))
    expect(linearTrouble(new LinearKeyRejected())).toBe(t('orchestrator.linear.signedOut'))
    expect(linearTrouble(new Error('boom'))).toBe(
      t('orchestrator.linear.failed', { message: 'boom' })
    )
  })
})

describe('ticketStates', () => {
  it('asks once for every id and returns the status of each ticket Linear knows', async () => {
    replies['TicketStates'] = {
      issues: {
        nodes: [{ identifier: 'M-1', state: { name: 'Done', type: 'completed' } }]
      }
    }
    expect(await source().ticketStates('p', ['M-1', 'M-2', 'N-7'])).toEqual(
      new Map([['M-1', { name: 'Done', type: 'completed' }]])
    )
    expect(calls).toHaveLength(1)
    expect(calls[0].variables['filter']).toEqual({
      or: [
        { team: { key: { eq: 'M' } }, number: { in: [1, 2] } },
        { team: { key: { eq: 'N' } }, number: { in: [7] } }
      ]
    })
  })

  it('asks nothing for no ids, and when the space has no Linear connection', async () => {
    expect(await source().ticketStates('p', [])).toEqual(new Map())
    state.spaces[0].identity.linearAccountId = null
    expect(await source().ticketStates('p', ['M-1'])).toBeNull()
    expect(calls).toEqual([])
  })
})
