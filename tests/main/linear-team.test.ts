import { expect, it } from 'vitest'
import { linearClient, LinearUnavailable } from '../../src/main/linear/api'
import { readTeam } from '../../src/main/linear/team'

const UUID = '00000000-0000-4000-8000-00000000000a'
const page = <T>(nodes: T[], more = false): { nodes: T[]; pageInfo: { hasNextPage: boolean } } => ({
  nodes,
  pageInfo: { hasNextPage: more }
})
const teamReply = (more: boolean): unknown => ({
  team: {
    id: UUID,
    key: 'ENG',
    name: 'Engineering',
    states: page(
      [
        { name: 'Done', type: 'completed', position: 0 },
        { name: 'Review', type: 'started', position: 2 },
        { name: 'Todo', type: 'unstarted', position: 0 },
        { name: 'Building', type: 'started', position: 1 }
      ],
      more
    ),
    members: page([{ name: 'Ann Smith', displayName: 'ann', email: 'ann@example.com' }], more)
  },
  labels: page(
    [
      { name: 'Kind', isGroup: true, parent: null },
      { name: 'Bug', isGroup: false, parent: { name: 'Kind' } },
      { name: 'Workspace label', isGroup: false, parent: null }
    ],
    more
  )
})

function fakeFetch(replies: unknown[]): {
  fetchImpl: typeof fetch
  calls: { query: string; variables: Record<string, unknown> }[]
} {
  const calls: { query: string; variables: Record<string, unknown> }[] = []
  const fetchImpl: typeof fetch = async (_url, init) => {
    calls.push(JSON.parse(String(init?.body)))
    return Response.json({ data: replies.shift() })
  }
  return { fetchImpl, calls }
}

it.each([true, false])(
  'resolves the team key, shapes ordered statuses, label groups and members, and preserves more=%s',
  async (more) => {
    const { fetchImpl, calls } = fakeFetch([
      { result: page([{ id: UUID, scope: 'Engineering' }]) },
      teamReply(more)
    ])
    expect(await readTeam(linearClient('test-key', { fetchImpl }), { team: 'eng' })).toEqual({
      id: UUID,
      key: 'ENG',
      name: 'Engineering',
      statuses: [
        { name: 'Todo', type: 'unstarted' },
        { name: 'Building', type: 'started' },
        { name: 'Review', type: 'started' },
        { name: 'Done', type: 'completed' }
      ],
      statusesMore: more,
      labels: [
        { name: 'Kind', isGroup: true, group: null },
        { name: 'Bug', isGroup: false, group: 'Kind' },
        { name: 'Workspace label', isGroup: false, group: null }
      ],
      labelsMore: more,
      members: [{ name: 'Ann Smith', displayName: 'ann', email: 'ann@example.com' }],
      membersMore: more
    })
    expect(calls).toHaveLength(2)
    expect(calls[0].variables).toEqual({ filter: { key: { eqIgnoreCase: 'eng' } } })
    expect(calls[1].variables).toEqual({
      id: UUID,
      labels: { or: [{ team: { id: { eq: UUID } } }, { team: { null: true } }] }
    })
    expect(calls[1].query.replace(/\s+/g, ' ').trim()).toBe(
      'query Team($id: String!, $labels: IssueLabelFilter!) { team(id: $id) { id key name states(first: 50, includeArchived: false) { nodes { name type position } pageInfo { hasNextPage } } members(first: 50, includeArchived: false, filter: { active: { eq: true } }) { nodes { name displayName email } pageInfo { hasNextPage } } } labels: issueLabels(first: 50, includeArchived: false, filter: $labels) { nodes { name isGroup parent { name } } pageInfo { hasNextPage } } }'
    )
  }
)

it('accepts a team id without a lookup and returns empty collections', async () => {
  const { fetchImpl, calls } = fakeFetch([
    {
      team: { id: UUID, key: 'ENG', name: 'Engineering', states: page([]), members: page([]) },
      labels: page([])
    }
  ])
  expect(await readTeam(linearClient('test-key', { fetchImpl }), { team: UUID })).toMatchObject({
    statuses: [],
    statusesMore: false,
    labels: [],
    labelsMore: false,
    members: [],
    membersMore: false
  })
  expect(calls).toHaveLength(1)
})

it('refuses a malformed reply instead of silently dropping missing collections', async () => {
  const { fetchImpl } = fakeFetch([{ team: null }])
  await expect(
    readTeam(linearClient('test-key', { fetchImpl }), { team: UUID })
  ).rejects.toBeInstanceOf(LinearUnavailable)
})
