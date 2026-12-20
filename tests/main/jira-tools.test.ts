import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { SessionManager } from '../../src/main/agents/session-manager'
import { LoopbackServer } from '../../src/main/comms/loopback-server'
import { MolylabMcp } from '../../src/main/comms/molylab-mcp'
import { COMMENT_BUDGET } from '../../src/main/tickets/read-budget'
import { registerJiraTools } from '../../src/main/jira/tools'
import { StateStore } from '../../src/main/store'
import { MAX_TICKET_BODY } from '../../src/main/tickets/tickets'
import { sessionOf, taskOf } from '../fixtures/session'

const SITE = 'https://team.atlassian.net'
const EMAIL = 'person@example.test'
const TOKEN = 'jira-test-token-1'
const BASIC = Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64')

const issueReply = (description: string): unknown => ({
  key: 'ABC-1',
  fields: {
    summary: 'Fix the board',
    issuetype: { name: 'Bug' },
    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
    project: { key: 'ABC', name: 'Alpha' },
    priority: { name: 'High' },
    assignee: { displayName: 'Ana' },
    reporter: null,
    labels: ['ui'],
    subtasks: [{ key: 'ABC-2', fields: { summary: 'Sub', status: { name: 'To Do' } } }],
    issuelinks: [
      {
        type: { inward: 'is blocked by', outward: 'blocks' },
        outwardIssue: { key: 'ABC-3', fields: { summary: 'Other' } }
      },
      {
        type: { inward: 'is blocked by', outward: 'blocks' },
        inwardIssue: { key: 'ABC-4', fields: { summary: 'Earlier' } }
      }
    ],
    created: '2026-12-01T10:00:00.000+0000',
    updated: '2026-12-02T10:00:00.000+0000',
    description
  }
})

const commentsReply = (bodies: string[], startAt = 0, total = bodies.length): unknown => ({
  startAt,
  total,
  comments: bodies.map((body, i) => ({
    id: String(100 - startAt - i),
    author: { displayName: 'Bo' },
    created: '2026-12-03T10:00:00.000+0000',
    body
  }))
})

describe('jira tools over MCP', () => {
  let root: string
  let store: StateStore
  let server: LoopbackServer
  let mcp: MolylabMcp
  let replies: (url: URL, init: RequestInit | undefined) => Response
  let requests: { url: URL; init: RequestInit | undefined }[]
  const clients: Client[] = []

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    requests.push({ url, init })
    return replies(url, init)
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'jira-tools-'))
    store = new StateStore(join(root, 'state.json'))
    store.update((state) => {
      state.jiraAccounts = [
        {
          id: 'jira',
          label: 'team.atlassian.net',
          site: SITE,
          email: EMAIL,
          secretRef: 'ref-jira',
          createdAt: '2026-01-01'
        }
      ]
      state.spaces[0].identity.jiraAccountId = 'jira'
      state.projects = [
        {
          id: 'p1',
          spaceId: state.spaces[0].id,
          name: 'Repo',
          slug: 'repo',
          repoPath: root,
          secrets: [],
          overrides: {}
        }
      ]
      state.tasks = [taskOf('t1', { projectId: 'p1' })]
      state.sessions = [sessionOf('s1', { taskId: 't1' })]
    })
    replies = (url) =>
      url.pathname.endsWith('/comment')
        ? Response.json(commentsReply(['first']))
        : Response.json(issueReply('Steps'))
    requests = []
    server = new LoopbackServer()
    await server.start()
    mcp = new MolylabMcp({ server, store, sessions: {} as SessionManager })
    registerJiraTools(mcp, {
      store,
      fetchImpl,
      readSecret: async (service) => (service === 'ref-jira' ? TOKEN : null)
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(clients.splice(0).map((client) => client.close()))
    await server.stop()
    await store.flush().catch(() => undefined)
    await rm(root, { recursive: true, force: true })
  })

  async function connect(jira = true): Promise<Client> {
    const auth = mcp.issueToken('s1', { jira })
    const client = new Client({ name: 'test', version: '1' })
    clients.push(client)
    await client.connect(
      new StreamableHTTPClientTransport(new URL(auth.url), {
        requestInit: { headers: { Authorization: `Bearer ${auth.token}` } }
      })
    )
    return client
  }

  async function call(
    name: string,
    args: Record<string, unknown>
  ): Promise<{ isError: boolean; text: string }> {
    const result = await (await connect()).callTool({ name, arguments: args })
    const content = result.content as { text?: string }[]
    return { isError: result.isError === true, text: content[0].text ?? '' }
  }

  it('lists the Jira commands only to sessions of a space with a Jira site', async () => {
    const names = async (jira: boolean): Promise<string[]> =>
      (await (await connect(jira)).listTools()).tools
        .map(({ name }) => name)
        .filter((name) => name.startsWith('jira_'))
    expect(await names(false)).toEqual([])
    expect(await names(true)).toEqual([
      'jira_read_issue',
      'jira_find_issues',
      'jira_create_issue',
      'jira_update_issue',
      'jira_comment',
      'jira_link_issues'
    ])
    const ctx = {
      callerSessionId: 's1',
      spaceId: store.get().spaces[0].id,
      linear: false,
      jira: true
    }
    expect(
      mcp.commands
        .visible(ctx)
        .filter(({ area }) => area === 'jira')
        .map(({ access }) => access)
    ).toEqual(['read', 'read', 'write', 'write', 'write', 'write'])
  })

  it('reads an issue by key or browse link with its fields, description and newest comments', async () => {
    replies = (url) =>
      url.pathname.endsWith('/comment')
        ? Response.json(commentsReply(['newest', 'older']))
        : Response.json(issueReply('Steps'))
    const byKey = await call('jira_read_issue', { issue: 'abc-1' })
    expect(byKey.isError).toBe(false)
    expect(JSON.parse(byKey.text)).toEqual({
      id: 'ABC-1',
      url: `${SITE}/browse/ABC-1`,
      title: 'Fix the board',
      type: 'Bug',
      status: { name: 'In Progress', category: 'indeterminate' },
      project: { key: 'ABC', name: 'Alpha' },
      priority: 'High',
      assignee: 'Ana',
      reporter: null,
      labels: ['ui'],
      parent: null,
      subIssues: [{ id: 'ABC-2', title: 'Sub', status: 'To Do' }],
      subIssuesMore: false,
      links: [
        { type: 'blocks', id: 'ABC-3', title: 'Other' },
        { type: 'is blocked by', id: 'ABC-4', title: 'Earlier' }
      ],
      linksMore: false,
      createdAt: '2026-12-01T10:00:00.000+0000',
      updatedAt: '2026-12-02T10:00:00.000+0000',
      description: 'Steps',
      descriptionNext: null,
      comments: [
        { id: '99', author: 'Bo', createdAt: '2026-12-03T10:00:00.000+0000', body: 'older' },
        { id: '100', author: 'Bo', createdAt: '2026-12-03T10:00:00.000+0000', body: 'newest' }
      ],
      moreComments: null
    })
    expect(requests.map(({ url }) => url.pathname)).toEqual([
      '/rest/api/2/issue/ABC-1',
      '/rest/api/2/issue/ABC-1/comment'
    ])
    expect(requests[1].url.searchParams.get('orderBy')).toBe('-created')
    expect(requests[0].init?.headers).toMatchObject({ Authorization: `Basic ${BASIC}` })

    requests = []
    expect((await call('jira_read_issue', { issue: `${SITE}/browse/ABC-1` })).isError).toBe(false)
    expect(requests[0].url.pathname).toBe('/rest/api/2/issue/ABC-1')
  })

  it.each([
    'ABC-1/../../myself',
    'abc',
    '../ABC-1',
    'ABC-1?x=1',
    'https://other.atlassian.net/browse/ABC-1',
    `${SITE}/browse/ABC-1%2F..`,
    `${SITE}/jira/browse/ABC-1`
  ])('refuses %s before any request', async (issue) => {
    const result = await call('jira_read_issue', { issue })
    expect(result).toEqual({
      isError: true,
      text: `Give a Jira issue as a key like ABC-123 or a ${SITE}/browse/ABC-123 link.`
    })
    expect(requests).toEqual([])
  })

  it('pages a long description and a comment thread over the budget', async () => {
    const long = 'd'.repeat(MAX_TICKET_BODY + 5)
    const big = 'c'.repeat(COMMENT_BUDGET - 5)
    replies = (url) =>
      url.pathname.endsWith('/comment')
        ? Response.json(commentsReply(['x'.repeat(5), big, 'y'], 0, 120))
        : Response.json(issueReply(long))
    const first = JSON.parse((await call('jira_read_issue', { issue: 'ABC-1' })).text) as {
      description: string
      descriptionNext: number | null
      comments: unknown[]
      moreComments: number | null
    }
    expect([...first.description]).toHaveLength(MAX_TICKET_BODY)
    expect(first.descriptionNext).toBe(MAX_TICKET_BODY)
    expect(first.comments).toHaveLength(2)
    expect(first.moreComments).toBe(2)

    requests = []
    replies = (url) =>
      url.pathname.endsWith('/comment')
        ? Response.json(commentsReply(['older'], 2, 120))
        : Response.json(issueReply(long))
    const rest = JSON.parse(
      (
        await call('jira_read_issue', {
          issue: 'ABC-1',
          descriptionFrom: MAX_TICKET_BODY,
          commentsFrom: 2
        })
      ).text
    ) as Record<string, unknown>
    expect(rest).toMatchObject({
      id: 'ABC-1',
      description: 'ddddd',
      descriptionNext: null,
      moreComments: 3
    })
    expect(rest).not.toHaveProperty('title')
    expect(
      requests.map(({ url }) => url.searchParams.get('fields') ?? url.searchParams.get('startAt'))
    ).toEqual(['description', '2'])
  })

  it('cuts a single comment longer than the budget', async () => {
    replies = (url) =>
      url.pathname.endsWith('/comment')
        ? Response.json(commentsReply(['z'.repeat(COMMENT_BUDGET + 1)]))
        : Response.json(issueReply(''))
    const read = JSON.parse((await call('jira_read_issue', { issue: 'ABC-1' })).text) as {
      comments: { body: string; cut?: true }[]
      moreComments: number | null
    }
    expect(read.comments[0].cut).toBe(true)
    expect(read.comments[0].body).toHaveLength(COMMENT_BUDGET)
    expect(read.moreComments).toBeNull()
  })

  it('finds by raw JQL or by plain text and pages with nextPageToken', async () => {
    replies = () =>
      Response.json({
        issues: [
          {
            key: 'ABC-7',
            fields: {
              summary: 'Found',
              issuetype: { name: 'Task' },
              status: { name: 'Done', statusCategory: { key: 'done' } },
              project: { key: 'ABC', name: 'Alpha' },
              priority: null,
              assignee: null,
              updated: '2026-12-04T00:00:00.000+0000'
            }
          }
        ],
        nextPageToken: 'next-1'
      })
    const jql = 'project = ABC ORDER BY created DESC'
    const found = await call('jira_find_issues', { jql, count: 5, cursor: 'prev' })
    expect(JSON.parse(found.text)).toEqual({
      issues: [
        {
          id: 'ABC-7',
          title: 'Found',
          type: 'Task',
          status: 'Done',
          project: 'ABC',
          priority: null,
          assignee: null,
          url: `${SITE}/browse/ABC-7`,
          updatedAt: '2026-12-04T00:00:00.000+0000'
        }
      ],
      nextCursor: 'next-1'
    })
    expect(requests[0].url.pathname).toBe('/rest/api/2/search/jql')
    expect(JSON.parse(String(requests[0].init?.body))).toMatchObject({
      jql,
      maxResults: 5,
      nextPageToken: 'prev'
    })

    requests = []
    await call('jira_find_issues', { text: 'login "fails" OR x\\ (now)' })
    expect(JSON.parse(String(requests[0].init?.body))).toMatchObject({
      jql: 'text ~ "login fails or x now" ORDER BY updated DESC',
      maxResults: 20
    })
    expect(JSON.parse(String(requests[0].init?.body))).not.toHaveProperty('nextPageToken')
  })

  it.each([
    [{}, 'Give exactly one of jql or text.'],
    [{ jql: 'a', text: 'b' }, 'Give exactly one of jql or text.'],
    [{ text: '"*?' }, 'Give text with at least one letter or digit.']
  ])('refuses a find of %j before any request', async (input, text) => {
    expect(await call('jira_find_issues', input)).toEqual({ isError: true, text })
    expect(requests).toEqual([])
  })

  it('says what Jira refused without mentioning accounts', async () => {
    replies = () =>
      Response.json({ errorMessages: ["Field 'nope' does not exist."] }, { status: 400 })
    expect(await call('jira_find_issues', { jql: 'nope = 1' })).toEqual({
      isError: true,
      text: "Jira refused: Field 'nope' does not exist."
    })
    replies = () => new Response('', { status: 404 })
    const missing = await call('jira_read_issue', { issue: 'ABC-9' })
    expect(missing.text).toBe('Jira has no such issue, or this space cannot see it.')
    expect(missing.text).not.toMatch(/account/i)
  })

  it('says a change Jira did not confirm is unconfirmed, and one with only the status failing kept its fields', async () => {
    replies = () => new Response('', { status: 503 })
    expect(await call('jira_comment', { issue: 'ABC-1', body: 'hi' })).toEqual({
      isError: true,
      text: 'Jira did not confirm this change, so it may or may not have been made. Check with jira_read_issue before trying again.'
    })
    replies = (url, init) =>
      url.pathname.endsWith('/transitions')
        ? init?.method === 'POST'
          ? Response.json({ errors: { resolution: 'Resolution is required.' } }, { status: 400 })
          : Response.json({ transitions: [{ id: '5', name: 'Done', to: { name: 'Done' } }] })
        : new Response(null, { status: 204 })
    expect(
      await call('jira_update_issue', { issue: 'ABC-1', title: 'New', status: 'Done' })
    ).toEqual({
      isError: true,
      text: 'The other fields were changed, but the status was not. Jira refused: resolution: Resolution is required.'
    })
  })

  it('never returns, throws or logs the token or its Basic form', async () => {
    const logged = [
      vi.spyOn(console, 'error'),
      vi.spyOn(console, 'warn'),
      vi.spyOn(console, 'log'),
      vi.spyOn(console, 'info')
    ]
    const echo = `${TOKEN} Basic ${BASIC}`
    replies = (url) =>
      url.pathname.endsWith('/comment')
        ? Response.json(commentsReply([echo]))
        : Response.json(issueReply(echo))
    const read = await call('jira_read_issue', { issue: 'ABC-1' })
    replies = () =>
      Response.json({ errorMessages: [echo], errors: { [TOKEN]: BASIC } }, { status: 400 })
    const refused = await call('jira_find_issues', { text: 'x' })
    replies = () => new Response(echo, { status: 500 })
    const failed = await call('jira_find_issues', { jql: 'x' })
    replies = () => new Response(echo)
    const unparsed = await call('jira_read_issue', { issue: 'ABC-1' })
    const seen = JSON.stringify([
      read,
      refused,
      failed,
      unparsed,
      logged.map((spy) => spy.mock.calls)
    ])
    expect(read.isError).toBe(false)
    expect([refused, failed, unparsed].map(({ isError }) => isError)).toEqual([true, true, true])
    expect(seen).not.toContain(TOKEN)
    expect(seen).not.toContain(BASIC)
  })
})
