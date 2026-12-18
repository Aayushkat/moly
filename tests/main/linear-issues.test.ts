import { expect, it } from 'vitest'
import type { LinearClient } from '../../src/main/linear/api'
import { findIssues, issueRef, readIssue } from '../../src/main/linear/issues'
import { COMMENT_BUDGET } from '../../src/main/tickets/read-budget'
import { MAX_TICKET_BODY } from '../../src/main/tickets/tickets'
import { t } from '../../src/renderer/src/strings/t'
import { linearComments, linearIssue } from '../fixtures/linear-issue'

const UUID = '0f8c2c7e-5b7a-4c1e-9a7d-2f4b6c8d0e1a'

const issueReply = (patch: Record<string, unknown> = {}): unknown => ({
  issue: linearIssue(patch)
})

function fakeClient(reply: unknown): {
  client: LinearClient
  calls: { query: string; variables: Record<string, unknown> }[]
} {
  const calls: { query: string; variables: Record<string, unknown> }[] = []
  const client: LinearClient = async (query, variables, schema) => {
    calls.push({ query, variables })
    return schema.parse(reply)
  }
  return { client, calls }
}

const squash = (query: string): string => query.replace(/\s+/g, ' ')

it('issueRef accepts ABC-123, abc-123, a UUID and a linear.app issue URL; it refuses anything else with badIssue', () => {
  expect(issueRef('ABC-123')).toBe('ABC-123')
  expect(issueRef('abc-123')).toBe('ABC-123')
  expect(issueRef(UUID)).toBe(UUID)
  expect(issueRef('https://linear.app/acme/issue/abc-12/some-title')).toBe('ABC-12')
  for (const bad of [
    '',
    'ABC',
    'ABC-',
    'ABC-12 ',
    'http://linear.app/acme/issue/ABC-12',
    'https://example.com/acme/issue/ABC-12',
    '{ issue }'
  ])
    expect(() => issueRef(bad)).toThrow(t('linear.tools.badIssue'))
})

it('readIssue sends first 50 on children, relations, inverseRelations, attachments and labels, and comments first 50 ordered by createdAt', async () => {
  const { client, calls } = fakeClient(issueReply())
  await readIssue(client, 'ENG-7')
  const query = squash(calls[0].query)
  for (const connection of ['children', 'relations', 'inverseRelations', 'attachments', 'labels'])
    expect(query).toContain(`${connection}(first: 50)`)
  expect(query).toMatch(/comments\(first: 50, orderBy: createdAt/)
  expect(calls[0].variables).toMatchObject({ id: 'ENG-7' })
})

it('it shapes fields, sub-issues and both relation directions with this issue names, and sets each More flag from hasNextPage', async () => {
  const { client } = fakeClient(issueReply())
  expect(await readIssue(client, 'ENG-7')).toEqual({
    id: 'ENG-7',
    url: 'https://linear.app/acme/issue/ENG-7/fix-login',
    title: 'Fix login',
    status: { name: 'In Progress', type: 'started' },
    team: { key: 'ENG', name: 'Engineering' },
    priority: 'High',
    assignee: 'Ann',
    creator: 'Bob',
    labels: ['Bug'],
    labelsMore: false,
    project: null,
    parent: { id: 'ENG-1', title: 'Auth' },
    subIssues: [{ id: 'ENG-8', title: 'Tests', status: 'Todo' }],
    subIssuesMore: true,
    relations: [
      { type: 'blocks', id: 'ENG-9', title: 'Release' },
      { type: 'duplicate_of', id: 'ENG-2', title: 'Old login' },
      { type: 'blocked_by', id: 'ENG-3', title: 'Schema' },
      { type: 'duplicated_by', id: 'ENG-4', title: 'Same' },
      { type: 'similar', id: 'ENG-5', title: 'Alike' }
    ],
    relationsMore: false,
    attachments: [{ title: 'PR 12', url: 'https://github.com/acme/app/pull/12' }],
    attachmentsMore: true,
    branchName: 'ann/eng-7-fix-login',
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    description: 'See ![shot](https://uploads.linear.app/a/shot.png)',
    descriptionNext: null,
    comments: [
      {
        id: 'c1',
        author: null,
        createdAt: '2026-11-01T00:00:00.000Z',
        replyTo: null,
        body: 'Older'
      },
      {
        id: 'c2',
        author: 'Ann',
        createdAt: '2026-11-01T00:00:00.000Z',
        replyTo: 'c1',
        body: 'Newer [log](https://uploads.linear.app/a/log.txt)'
      }
    ],
    moreComments: null,
    images: [{ name: 'shot', url: 'https://uploads.linear.app/a/shot.png' }],
    files: [{ name: 'log', url: 'https://uploads.linear.app/a/log.txt' }]
  })
})

it('a description over 20 000 code points is cut with descriptionNext; descriptionFrom returns the rest', async () => {
  const long = '😀'.repeat(MAX_TICKET_BODY) + 'tail ![t](https://uploads.linear.app/a/t.png)'
  const full = await readIssue(fakeClient(issueReply({ description: long })).client, 'ENG-7')
  expect(full).toMatchObject({
    description: '😀'.repeat(MAX_TICKET_BODY),
    descriptionNext: MAX_TICKET_BODY,
    images: []
  })
  const { client, calls } = fakeClient({ issue: { identifier: 'ENG-7', description: long } })
  expect(await readIssue(client, 'ENG-7', { descriptionFrom: MAX_TICKET_BODY })).toEqual({
    id: 'ENG-7',
    description: 'tail ![t](https://uploads.linear.app/a/t.png)',
    descriptionNext: null,
    images: [{ name: 't', url: 'https://uploads.linear.app/a/t.png' }],
    files: []
  })
  expect(squash(calls[0].query)).not.toContain('comments')
})

it('an image link that the description cut falls inside is listed with the page it starts on, once', async () => {
  const link = '![shot](https://uploads.linear.app/a/shot.png)'
  const long = 'x'.repeat(MAX_TICKET_BODY - 10) + link + ' end'
  const first = await readIssue(fakeClient(issueReply({ description: long })).client, 'ENG-7')
  expect(first).toMatchObject({
    descriptionNext: MAX_TICKET_BODY,
    images: [{ name: 'shot', url: 'https://uploads.linear.app/a/shot.png' }]
  })
  const { client } = fakeClient({ issue: { identifier: 'ENG-7', description: long } })
  const rest = await readIssue(client, 'ENG-7', { descriptionFrom: MAX_TICKET_BODY })
  expect(rest).toMatchObject({ descriptionNext: null, images: [] })
})

it('comments fill 30 000 code points from the newest, end the page at the first that does not fit, and set moreComments to its cursor; commentsBefore returns the next older page', async () => {
  const half = 'x'.repeat(COMMENT_BUDGET / 2)
  const comments = linearComments([
    { id: 'c4', body: half },
    { id: 'c3', body: half },
    { id: 'c2', body: 'y' },
    { id: 'c1', body: 'z' }
  ])
  const full = await readIssue(fakeClient(issueReply({ comments })).client, 'ENG-7')
  expect(full).toMatchObject({ moreComments: 'cursor-c3' })
  expect(full.comments?.map(({ id }) => id)).toEqual(['c3', 'c4'])

  const older = linearComments([{ id: 'c2', body: 'y' }], true)
  const { client, calls } = fakeClient({ issue: { identifier: 'ENG-7', comments: older } })
  expect(await readIssue(client, 'ENG-7', { commentsBefore: 'cursor-c3' })).toEqual({
    id: 'ENG-7',
    comments: [
      { id: 'c2', author: 'Ann', createdAt: '2026-11-01T00:00:00.000Z', replyTo: null, body: 'y' }
    ],
    moreComments: 'cursor-c2',
    images: [],
    files: []
  })
  expect(calls[0].variables).toMatchObject({ id: 'ENG-7', commentsBefore: 'cursor-c3' })
  expect(squash(calls[0].query)).toMatch(/comments\(first: 50, orderBy: createdAt, after: /)
  expect(squash(calls[0].query)).not.toContain('description')
})

it('a single comment over the budget is cut and marked cut', async () => {
  const comments = linearComments([
    { id: 'c2', body: 'x'.repeat(COMMENT_BUDGET + 10) },
    { id: 'c1', body: 'older' }
  ])
  const view = await readIssue(fakeClient(issueReply({ comments })).client, 'ENG-7')
  expect(view).toMatchObject({
    comments: [{ id: 'c2', body: 'x'.repeat(COMMENT_BUDGET), cut: true }],
    moreComments: 'cursor-c2'
  })
})

it('pins the comment budget', () => {
  expect(COMMENT_BUDGET).toBe(30_000)
})

type Call = { query: string; variables: Record<string, unknown> }

const summary = (id: string): unknown => ({
  identifier: id,
  title: `Title ${id}`,
  url: `https://linear.app/acme/issue/${id}`,
  priorityLabel: 'High',
  updatedAt: '2026-11-01T00:00:00.000Z',
  state: { name: 'Todo' },
  team: { key: 'ENG' },
  assignee: null
})

function findClient(
  lookups: Record<string, { id: string; shown: string; scope?: unknown }[]> = {},
  page: { nodes?: unknown[]; hasNextPage?: boolean; endCursor?: string | null } = {}
): { client: LinearClient; calls: Call[] } {
  const calls: Call[] = []
  const client: LinearClient = async (query, variables, schema) => {
    calls.push({ query, variables })
    const q = squash(query)
    if (q.includes('SearchIssues') || q.includes('FindIssues'))
      return schema.parse({
        result: {
          nodes: page.nodes ?? [summary('ENG-1')],
          pageInfo: { hasNextPage: page.hasNextPage ?? false, endCursor: page.endCursor ?? null }
        }
      })
    const filter = JSON.stringify(variables.filter)
    const contains = filter.includes('containsIgnoreCase')
    const nodes = (contains ? lookups['result:contains'] : lookups.result) ?? []
    return schema.parse({ result: { nodes, pageInfo: { hasNextPage: false } } })
  }
  return { client, calls }
}

const searches = (calls: Call[]): Call[] =>
  calls.filter(({ query }) => /FindIssues|SearchIssues/.test(query))
const filterOf = (call: Call): Record<string, unknown> =>
  call.variables.filter as Record<string, unknown>

it('with query it calls searchIssues with the term and the filter; without it, issues ordered by updatedAt', async () => {
  const withQuery = findClient()
  await findIssues(withQuery.client, { query: 'login', count: 20 })
  const [search] = searches(withQuery.calls)
  expect(squash(search.query)).toContain('searchIssues(term: $term')
  expect(search.variables).toMatchObject({ term: 'login', first: 20 })
  expect(filterOf(search)).toBeDefined()

  const without = findClient()
  await findIssues(without.client, { count: 5 })
  const [list] = searches(without.calls)
  expect(squash(list.query)).toContain('issues(filter: $filter')
  expect(squash(list.query)).toContain('orderBy: updatedAt')
  expect(list.variables).toMatchObject({ first: 5 })
})

it('without status or includeDone, completed and canceled are left out; a status filter replaces that', async () => {
  const open = findClient()
  await findIssues(open.client, { assignee: 'anyone', count: 20 })
  expect(filterOf(searches(open.calls)[0])).toEqual({
    state: { type: { nin: ['completed', 'canceled'] } }
  })

  const done = findClient()
  await findIssues(done.client, { assignee: 'anyone', includeDone: true, count: 20 })
  expect(filterOf(searches(done.calls)[0])).toEqual({})

  const named = findClient({ result: [{ id: 'st-1', shown: 'Done', scope: { key: 'ENG' } }] })
  await findIssues(named.client, { assignee: 'anyone', status: 'done', count: 20 })
  expect(filterOf(searches(named.calls)[0])).toEqual({
    state: { name: { eqIgnoreCase: 'done' } }
  })
})

it('with neither query nor team, assignee defaults to me; anyone sets no assignee filter; none filters null', async () => {
  const byDefault = findClient()
  await findIssues(byDefault.client, { count: 20, includeDone: true })
  expect(filterOf(searches(byDefault.calls)[0])).toEqual({ assignee: { isMe: { eq: true } } })

  const withQuery = findClient()
  await findIssues(withQuery.client, { query: 'x', count: 20, includeDone: true })
  expect(filterOf(searches(withQuery.calls)[0])).toEqual({})

  const withTeam = findClient({ result: [{ id: 'team-1', shown: 'ENG', scope: 'Engineering' }] })
  await findIssues(withTeam.client, { team: 'eng', count: 20, includeDone: true })
  expect(filterOf(searches(withTeam.calls)[0])).toEqual({ team: { id: { in: ['team-1'] } } })

  const anyone = findClient()
  await findIssues(anyone.client, { assignee: 'anyone', count: 20, includeDone: true })
  expect(filterOf(searches(anyone.calls)[0])).toEqual({})

  const none = findClient()
  await findIssues(none.client, { assignee: 'none', count: 20, includeDone: true })
  expect(filterOf(searches(none.calls)[0])).toEqual({ assignee: { null: true } })

  const person = findClient({ result: [{ id: 'user-1', shown: 'Ann', scope: 'ann@acme.com' }] })
  await findIssues(person.client, { assignee: 'ann@acme.com', count: 20, includeDone: true })
  expect(filterOf(searches(person.calls)[0])).toEqual({ assignee: { id: { in: ['user-1'] } } })
})

const kinds = {
  team: 'linear.tools.kindTeam',
  status: 'linear.tools.kindStatus',
  label: 'linear.tools.kindLabel',
  project: 'linear.tools.kindProject'
} as const

it.each([
  ['team', { team: 'NOPE' }],
  ['status', { status: 'Nope' }],
  ['label', { label: 'Nope' }],
  ['project', { project: 'Nope' }]
] as const)(
  'a %s name that matches nothing returns unknownName and runs no search',
  async (kind, input) => {
    const { client, calls } = findClient({
      'result:contains': [
        { id: '1', shown: 'Alpha' },
        { id: '2', shown: 'Beta' }
      ]
    })
    await expect(findIssues(client, { ...input, count: 20 })).rejects.toThrow(
      t('linear.tools.unknownName', {
        kind: t(kinds[kind]),
        name: Object.values(input)[0],
        names: 'Alpha, Beta'
      })
    )
    expect(searches(calls)).toEqual([])
  }
)

it('unknownName falls back to the first names of that kind', async () => {
  const fallback: LinearClient = async (_query, variables, schema) =>
    JSON.stringify(variables.filter).includes('zzz')
      ? schema.parse({ result: { nodes: [], pageInfo: { hasNextPage: false } } })
      : schema.parse({
          result: { nodes: [{ id: '1', shown: 'Only' }], pageInfo: { hasNextPage: true } }
        })
  await expect(findIssues(fallback, { team: 'zzz', count: 20 })).rejects.toThrow(
    `Only${t('linear.tools.andMore')}`
  )
})

it('a status name shared by many teams filters by the name, not by the first ids found', async () => {
  const states = Array.from({ length: 10 }, (_, n) => ({
    id: `st-${n}`,
    shown: 'Done',
    scope: { key: `T${n}` }
  }))
  const { client, calls } = findClient({ result: states })
  await findIssues(client, {
    assignee: 'anyone',
    team: UUID,
    status: 'Done',
    label: 'Bug',
    count: 20
  })
  expect(filterOf(searches(calls)[0])).toMatchObject({
    state: { name: { eqIgnoreCase: 'Done' } },
    labels: { some: { name: { eqIgnoreCase: 'Bug' } } }
  })
})

it('a name lookup asks for at most 10 names, and unknownName lists no more', async () => {
  const names = Array.from({ length: 10 }, (_, n) => ({ id: `${n}`, shown: `Team${n}` }))
  const { client, calls } = findClient({ 'result:contains': names })
  await expect(findIssues(client, { team: 'zzz', count: 20 })).rejects.toThrow(
    names.map(({ shown }) => shown).join(', ')
  )
  expect(calls.every(({ query }) => squash(query).includes('first: 10'))).toBe(true)
})

it('an id is used as is, without a lookup', async () => {
  const { client, calls } = findClient()
  await findIssues(client, { assignee: 'anyone', team: UUID, status: UUID, count: 20 })
  expect(calls).toHaveLength(1)
  expect(filterOf(calls[0])).toMatchObject({
    team: { id: { in: [UUID] } },
    state: { id: { eq: UUID } }
  })
})

it('nextCursor is the end cursor when there is a next page, else null', async () => {
  const more = findClient({}, { hasNextPage: true, endCursor: 'next-1' })
  const first = await findIssues(more.client, { count: 20, cursor: 'c0' })
  expect(first.nextCursor).toBe('next-1')
  expect(searches(more.calls)[0].variables).toMatchObject({ after: 'c0' })
  expect(first.issues).toEqual([
    {
      id: 'ENG-1',
      title: 'Title ENG-1',
      status: 'Todo',
      team: 'ENG',
      assignee: null,
      priority: 'High',
      url: 'https://linear.app/acme/issue/ENG-1',
      updatedAt: '2026-11-01T00:00:00.000Z'
    }
  ])
  const last = findClient({}, { hasNextPage: false, endCursor: 'ignored' })
  expect((await findIssues(last.client, { count: 20 })).nextCursor).toBeNull()
})

it('attachments on the upload host join images and files after inline media, deduplicated; other hosts are ignored', async () => {
  const attachments = {
    nodes: [
      { title: 'PR 12', url: 'https://github.com/acme/app/pull/12' },
      { title: 'dup', url: 'https://uploads.linear.app/a/shot.png' },
      { title: 'Screen', url: 'https://uploads.linear.app/b/screen.PNG?x=1' },
      { title: 'trace', url: 'https://uploads.linear.app/b/trace.zip' },
      { title: 'fake', url: 'https://uploads.linear.app.evil.test/c/x.png' }
    ],
    pageInfo: { hasNextPage: false }
  }
  const view = await readIssue(fakeClient(issueReply({ attachments })).client, 'ENG-7')
  expect(view).toMatchObject({
    images: [
      { name: 'shot', url: 'https://uploads.linear.app/a/shot.png' },
      { name: 'Screen', url: 'https://uploads.linear.app/b/screen.PNG?x=1' }
    ],
    files: [
      { name: 'log', url: 'https://uploads.linear.app/a/log.txt' },
      { name: 'trace', url: 'https://uploads.linear.app/b/trace.zip' }
    ]
  })
})

it('an attachment on the upload host without a file extension is an image candidate', async () => {
  const attachments = {
    nodes: [{ title: 'Screen', url: 'https://uploads.linear.app/acme/1/f9' }],
    pageInfo: { hasNextPage: false }
  }
  const view = await readIssue(fakeClient(issueReply({ attachments })).client, 'ENG-7')
  expect(view).toMatchObject({
    images: expect.arrayContaining([
      { name: 'Screen', url: 'https://uploads.linear.app/acme/1/f9' }
    ])
  })
})
