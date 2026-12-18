import { describe, expect, it } from 'vitest'
import { JiraWriteUnknown, jiraClient } from '../../src/main/jira/api'
import {
  JiraStatusNotChanged,
  commentJiraIssue,
  createJiraIssue,
  linkJiraIssues,
  updateJiraIssue
} from '../../src/main/jira/changes'

const SITE = 'https://team.atlassian.net'

type Route = (url: URL, body: unknown) => Response | undefined

function fakeJira(route: Route): {
  client: ReturnType<typeof jiraClient>
  writes: { method: string; path: string; body: unknown }[]
} {
  const writes: { method: string; path: string; body: unknown }[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    const method = init?.method ?? 'GET'
    if (method !== 'GET') writes.push({ method, path: url.pathname.slice(11), body })
    const reply = route(url, body)
    if (!reply) throw new Error(`unexpected ${method} ${url.pathname}${url.search}`)
    return reply
  }
  return { client: jiraClient(SITE, 'a@example.test', 'token', { fetchImpl }), writes }
}

const empty = (): Response => new Response(null, { status: 204 })
const people = (...names: [string, string][]): Response =>
  Response.json(
    names.map(([displayName, emailAddress], i) => ({
      accountId: `acc-${i}`,
      displayName,
      emailAddress,
      active: true
    }))
  )
const transitions = Response.json.bind(Response, {
  transitions: [
    { id: '11', name: 'Start work', to: { name: 'In Progress' } },
    { id: '21', name: 'Done', to: { name: 'Done' } },
    { id: '31', name: 'Close', to: { name: 'Done' } }
  ]
})

describe('jira create', () => {
  it('creates a Task by default with the resolved priority and assignee', async () => {
    const { client, writes } = fakeJira((url) => {
      if (url.pathname.endsWith('/priority/search'))
        return Response.json({ values: [{ id: '2', name: 'High' }] })
      if (url.pathname.endsWith('/user/assignable/search')) {
        expect(url.searchParams.get('project')).toBe('ABC')
        return people(['Ana Lee', 'ana@example.test'])
      }
      return Response.json({ key: 'ABC-7' }, { status: 201 })
    })
    expect(
      await createJiraIssue(client, SITE, {
        project: 'abc',
        type: 'Task',
        title: 'Fix it',
        description: 'h1. Steps',
        labels: ['ui'],
        priority: 'high',
        assignee: 'ana lee'
      })
    ).toEqual({ id: 'ABC-7', url: `${SITE}/browse/ABC-7` })
    expect(writes[0].body).toEqual({
      fields: {
        project: { key: 'ABC' },
        issuetype: { name: 'Task' },
        summary: 'Fix it',
        description: 'h1. Steps',
        labels: ['ui'],
        priority: { id: '2' },
        assignee: { accountId: 'acc-0' }
      }
    })
  })

  it("returns the fields a project requires, with Jira's field names", async () => {
    const { client } = fakeJira(() =>
      Response.json(
        { errorMessages: [], errors: { customfield_10010: 'Team is required.' } },
        { status: 400 }
      )
    )
    await expect(
      createJiraIssue(client, SITE, { project: 'ABC', type: 'Task', title: 'x' })
    ).rejects.toThrow('customfield_10010: Team is required.')
  })

  it('says a create whose reply never arrived is unconfirmed', async () => {
    const { client } = fakeJira(() => new Response('oops', { status: 502 }))
    await expect(
      createJiraIssue(client, SITE, { project: 'ABC', type: 'Task', title: 'x' })
    ).rejects.toBeInstanceOf(JiraWriteUnknown)
  })
})

describe('jira update', () => {
  it('edits fields, changes labels and moves the status by target status name', async () => {
    const { client, writes } = fakeJira((url, body) => {
      if (url.pathname.endsWith('/transitions') && !body) return transitions()
      if (url.pathname.endsWith('/myself')) return Response.json({ accountId: 'me-1' })
      return empty()
    })
    await updateJiraIssue(client, SITE, {
      issue: 'abc-1',
      title: 'New',
      status: 'in progress',
      assignee: 'me',
      addLabels: ['a'],
      removeLabels: ['b']
    })
    expect(writes).toEqual([
      {
        method: 'PUT',
        path: '/issue/ABC-1',
        body: {
          fields: { summary: 'New', assignee: { accountId: 'me-1' } },
          update: { labels: [{ add: 'a' }, { remove: 'b' }] }
        }
      },
      { method: 'POST', path: '/issue/ABC-1/transitions', body: { transition: { id: '11' } } }
    ])
  })

  it('clears the assignee with none', async () => {
    const { client, writes } = fakeJira(() => empty())
    await updateJiraIssue(client, SITE, { issue: 'ABC-1', assignee: 'none' })
    expect(writes[0].body).toEqual({ fields: { assignee: null } })
  })

  it('lists the available transitions for an unknown one and writes nothing', async () => {
    const { client, writes } = fakeJira(() => transitions())
    await expect(
      updateJiraIssue(client, SITE, { issue: 'ABC-1', status: 'Shipped', title: 'x' })
    ).rejects.toThrow(
      'No transition or status named "Shipped" for ABC-1. Available: Start work (to In Progress), Done (to Done), Close (to Done)'
    )
    expect(writes).toEqual([])
  })

  it('asks for a transition name when several lead to the status', async () => {
    const { client, writes } = fakeJira(() =>
      Response.json({
        transitions: [
          { id: '21', name: 'Finish', to: { name: 'Done' } },
          { id: '31', name: 'Close', to: { name: 'Done' } }
        ]
      })
    )
    await expect(updateJiraIssue(client, SITE, { issue: 'ABC-1', status: 'done' })).rejects.toThrow(
      'More than one transition of ABC-1 leads to "done": Finish, Close. Give the transition name.'
    )
    expect(writes).toEqual([])
  })

  it.each([
    [
      'Ana',
      [
        ['Ana Lee', 'ana@example.test'],
        ['Ana Ruiz', 'ruiz@example.test']
      ],
      'No one who can be assigned here has the name or email "Ana". People found: Ana Lee <ana@example.test>; Ana Ruiz <ruiz@example.test>'
    ],
    [
      'Ann',
      [['Annabelle Smith', 'as@example.test']],
      'No one who can be assigned here has the name or email "Ann". People found: Annabelle Smith <as@example.test>'
    ],
    [
      'Ana Lee',
      [
        ['Ana Lee', 'ana@example.test'],
        ['ana lee', 'other@example.test']
      ],
      'More than one person has the name or email "Ana Lee": Ana Lee <ana@example.test>; ana lee <other@example.test>. Give the email of one of them.'
    ]
  ] as [string, [string, string][], string][])(
    'does not guess an assignee for %s and lists who was found',
    async (assignee, found, message) => {
      const { client, writes } = fakeJira(() => people(...found))
      await expect(updateJiraIssue(client, SITE, { issue: 'ABC-1', assignee })).rejects.toThrow(
        message
      )
      expect(writes).toEqual([])
    }
  )

  it('takes the one person an email finds when Jira hides their email', async () => {
    const { client, writes } = fakeJira((url) =>
      url.pathname.endsWith('/search')
        ? Response.json([{ accountId: 'acc-9', displayName: 'Bo', active: true }])
        : empty()
    )
    await updateJiraIssue(client, SITE, { issue: 'ABC-1', assignee: 'bo@example.test' })
    expect(writes[0].body).toEqual({ fields: { assignee: { accountId: 'acc-9' } } })
  })

  it('takes the one exact match among several people', async () => {
    const { client, writes } = fakeJira((url) =>
      url.pathname.endsWith('/search')
        ? people(['Ana Lee', 'ana@example.test'], ['Ana Lee-Smith', 'als@example.test'])
        : empty()
    )
    await updateJiraIssue(client, SITE, { issue: 'ABC-1', assignee: 'ana lee' })
    expect(writes[0].body).toEqual({ fields: { assignee: { accountId: 'acc-0' } } })
  })

  it('lists the priorities for an unknown one', async () => {
    const { client } = fakeJira(() =>
      Response.json({
        values: [
          { id: '1', name: 'Highest' },
          { id: '3', name: 'Medium' }
        ]
      })
    )
    await expect(updateJiraIssue(client, SITE, { issue: 'ABC-1', priority: 'P1' })).rejects.toThrow(
      'No priority named "P1". Priorities: Highest, Medium'
    )
  })

  it('says the fields changed when only the transition after them failed', async () => {
    const { client } = fakeJira((url, body) => {
      if (url.pathname.endsWith('/transitions'))
        return body
          ? Response.json({ errors: { resolution: 'Resolution is required.' } }, { status: 400 })
          : transitions()
      return empty()
    })
    const failed = await updateJiraIssue(client, SITE, {
      issue: 'ABC-1',
      title: 'x',
      status: 'Start work'
    }).catch((error: unknown) => error)
    expect(failed).toBeInstanceOf(JiraStatusNotChanged)
  })

  it('says a transition after saved fields is unconfirmed when its reply never arrived', async () => {
    const { client } = fakeJira((url, body) => {
      if (url.pathname.endsWith('/transitions'))
        return body ? new Response('', { status: 503 }) : transitions()
      return empty()
    })
    await expect(
      updateJiraIssue(client, SITE, { issue: 'ABC-1', title: 'x', status: 'Start work' })
    ).rejects.toBeInstanceOf(JiraWriteUnknown)
  })

  it.each([
    [{}, 'Give at least one field to change.'],
    [{ labels: ['a'], addLabels: ['b'] }, 'Give labels, or addLabels and removeLabels, not both.']
  ])('refuses %j before any request', async (input, message) => {
    const { client, writes } = fakeJira(() => undefined)
    await expect(updateJiraIssue(client, SITE, { issue: 'ABC-1', ...input })).rejects.toThrow(
      message
    )
    expect(writes).toEqual([])
  })
})

describe('jira comment and link', () => {
  it('posts a wiki markup comment and returns its link', async () => {
    const { client, writes } = fakeJira(() => Response.json({ id: '10001' }, { status: 201 }))
    expect(await commentJiraIssue(client, SITE, { issue: 'ABC-1', body: '*done*' })).toEqual({
      id: '10001',
      url: `${SITE}/browse/ABC-1?focusedCommentId=10001`
    })
    expect(writes[0]).toEqual({
      method: 'POST',
      path: '/issue/ABC-1/comment',
      body: { body: '*done*' }
    })
  })

  const linkTypes = (): Response =>
    Response.json({
      issueLinkTypes: [{ id: '1', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }]
    })

  it('links two issues with a checked link type', async () => {
    const { client, writes } = fakeJira((url) =>
      url.pathname.endsWith('/issueLinkType') ? linkTypes() : new Response('', { status: 201 })
    )
    expect(
      await linkJiraIssues(client, SITE, { issue: 'ABC-1', type: 'blocks', other: 'ABC-2' })
    ).toEqual({ link: 'ABC-1 blocks ABC-2' })
    expect(writes[0].body).toEqual({
      type: { id: '1' },
      inwardIssue: { key: 'ABC-1' },
      outwardIssue: { key: 'ABC-2' }
    })
  })

  it('lists the link types for an unknown one', async () => {
    const { client, writes } = fakeJira(() => linkTypes())
    await expect(
      linkJiraIssues(client, SITE, { issue: 'ABC-1', type: 'Causes', other: 'ABC-2' })
    ).rejects.toThrow('No link type named "Causes". Link types: Blocks (blocks)')
    expect(writes).toEqual([])
  })
})
