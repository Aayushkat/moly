import { expect, it } from 'vitest'
import { LinearUnavailable, LinearWriteUnknown, linearClient } from '../../src/main/linear/api'
import { unrelateIssues } from '../../src/main/linear/changes'
import { t } from '../../src/renderer/src/strings/t'

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
type Relation = { id: string; type: string; target: { id: string } }
type Connection = { nodes: Relation[]; pageInfo: { hasNextPage: boolean } }
type Call = { query: string; variables: Record<string, unknown> }

const node = (type: string, target = B, id = 'relation-1'): Relation => ({
  id,
  type,
  target: { id: target }
})
const connection = (nodes: Relation[] = [], hasNextPage = false): Connection => ({
  nodes,
  pageInfo: { hasNextPage }
})
const data = (
  relations = connection(),
  inverseRelations = connection(),
  other = B
): {
  issue: { id: string; relations: Connection; inverseRelations: Connection }
  other: { id: string }
} => ({
  issue: { id: A, relations, inverseRelations },
  other: { id: other }
})

function fake(
  read: unknown,
  write: unknown = { issueRelationDelete: { success: true } }
): { client: ReturnType<typeof linearClient>; calls: Call[] } {
  const calls: Call[] = []
  const fetchImpl: typeof fetch = async (_url, init) => {
    const call = JSON.parse(String(init?.body)) as (typeof calls)[number]
    calls.push(call)
    const reply = call.query.includes('mutation') ? write : read
    if (reply instanceof Error) throw reply
    return Response.json({ data: reply })
  }
  return { client: linearClient('test-key', { fetchImpl }), calls }
}

it.each([
  ['blocks', false, 'blocks'],
  ['blocked_by', true, 'blocks'],
  ['related', false, 'related'],
  ['related', true, 'related'],
  ['duplicate_of', false, 'duplicate']
] as const)('removes %s (inverse: %s) by its relation id', async (type, inverse, stored) => {
  const matches = connection([node(stored)])
  const decoys = connection([node(stored, A, 'wrong-issue'), node('other')])
  const f = fake(data(inverse ? decoys : matches, inverse ? matches : decoys))
  expect(await unrelateIssues(f.client, { issue: 'ENG-7', type, other: 'ENG-8' })).toEqual({
    success: true
  })
  expect(f.calls[0].query).toContain('relations(first: 50)')
  expect(f.calls[0].query).toContain('inverseRelations(first: 50)')
  expect(f.calls[0].query).toContain('target: relatedIssue { id }')
  expect(f.calls[0].query).toContain('target: issue { id }')
  expect(f.calls[1].query).toContain('issueRelationDelete(id: $id)')
  expect(f.calls[1].variables).toEqual({ id: 'relation-1' })
})

it.each([
  ['eng-8', 'ENG-8'],
  ['https://linear.app/acme/issue/ENG-8/title', 'ENG-8'],
  [B, B]
])('resolves the other issue given as %s', async (other, expected) => {
  const f = fake(data(connection([node('blocks')])))
  await unrelateIssues(f.client, {
    issue: 'https://linear.app/acme/issue/ENG-7/title',
    type: 'blocks',
    other
  })
  expect(f.calls[0].variables).toEqual({ id: 'ENG-7', other: expected })
  expect(f.calls[1].variables).toEqual({ id: 'relation-1' })
})

it.each(['blocks', 'blocked_by', 'related', 'duplicate_of'] as const)(
  'reports no match for %s without writing',
  async (type) => {
    const f = fake(data(connection([node('other'), node('blocks', A)])))
    await expect(unrelateIssues(f.client, { issue: 'ENG-7', type, other: B })).rejects.toThrow(
      t('linear.tools.noRelation')
    )
    expect(f.calls).toHaveLength(1)
  }
)

it.each([
  ['blocks', false, 'blocks'],
  ['blocked_by', true, 'blocks'],
  ['duplicate_of', false, 'duplicate']
] as const)('does not remove %s in the opposite direction', async (type, inverse, stored) => {
  const matches = connection([node(stored)])
  const f = fake(data(inverse ? matches : connection(), inverse ? connection() : matches))
  await expect(unrelateIssues(f.client, { issue: 'ENG-7', type, other: B })).rejects.toThrow(
    t('linear.tools.noRelation')
  )
  expect(f.calls).toHaveLength(1)
})

it.each([
  ['blocks', false],
  ['blocked_by', true],
  ['related', false],
  ['related', true],
  ['duplicate_of', false]
] as const)('reports an incomplete %s search (inverse: %s)', async (type, inverse) => {
  const more = connection([], true)
  const f = fake(data(inverse ? connection() : more, inverse ? more : connection()))
  await expect(unrelateIssues(f.client, { issue: 'ENG-7', type, other: B })).rejects.toThrow(
    t('linear.tools.relationsIncomplete')
  )
  expect(f.calls).toHaveLength(1)
})

it('can remove a visible match when there are further pages', async () => {
  const f = fake(data(connection([node('blocks')], true)))
  expect(await unrelateIssues(f.client, { issue: A, type: 'blocks', other: B })).toEqual({
    success: true
  })
})

it.each([
  ['eng-7', 'https://linear.app/acme/issue/ENG-7/title'],
  [A, A.toUpperCase()],
  ['ENG-7', A]
])('rejects self references %s and %s', async (issue, other) => {
  const f = fake(data(connection(), connection(), A))
  await expect(unrelateIssues(f.client, { issue, type: 'related', other })).rejects.toThrow(
    t('linear.tools.sameIssue')
  )
  expect(f.calls).toHaveLength(issue === 'ENG-7' ? 1 : 0)
})

it('validates both references before any request', async () => {
  const f = fake(data())
  for (const [issue, other] of [
    ['bad', B],
    [A, 'bad']
  ])
    await expect(unrelateIssues(f.client, { issue, type: 'blocks', other })).rejects.toThrow(
      t('linear.tools.badIssue')
    )
  expect(f.calls).toHaveLength(0)
})

it.each([
  new Error('lost'),
  {},
  { issue: null },
  { ...data(), issue: { ...data().issue, relations: { nodes: [], pageInfo: {} } } }
])('does not write when the relation read fails or is incomplete', async (read) => {
  const f = fake(read)
  await expect(
    unrelateIssues(f.client, { issue: A, type: 'blocks', other: B })
  ).rejects.toBeInstanceOf(LinearUnavailable)
  expect(f.calls).toHaveLength(1)
})

it.each([new Error('lost'), {}, { issueRelationDelete: { success: false } }])(
  'reports an uncertain delete when it is not confirmed',
  async (write) => {
    const f = fake(data(connection([node('blocks')])), write)
    await expect(
      unrelateIssues(f.client, { issue: A, type: 'blocks', other: B })
    ).rejects.toBeInstanceOf(LinearWriteUnknown)
    expect(f.calls).toHaveLength(2)
  }
)
