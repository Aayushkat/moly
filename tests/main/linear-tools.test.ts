import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { SessionManager } from '../../src/main/agents/session-manager'
import { LoopbackServer } from '../../src/main/comms/loopback-server'
import { DUPLICATE_WINDOW_MS } from '../../src/main/comms/guard'
import { MolylabMcp } from '../../src/main/comms/molylab-mcp'
import { MAX_IMAGE_BYTES, MAX_READ_IMAGE_BYTES } from '../../src/main/linear/media'
import {
  LINEAR_CALL_DEADLINE_MS,
  readLinearTicket,
  registerLinearTools
} from '../../src/main/linear/tools'
import { StateStore } from '../../src/main/store'
import { t } from '../../src/renderer/src/strings/t'
import { linearComments, linearIssue } from '../fixtures/linear-issue'
import { assignLinear } from '../fixtures/linear-server'
import { solidPng } from '../fixtures/png'
import { sessionOf, taskOf } from '../fixtures/session'

const KEY = 'lin_api_test-1'
const upload = (n: number): string => `https://uploads.linear.app/acme/${n}/shot-${n}.png`

const issueWith = (description: string, comments: string[] = []): unknown => ({
  data: {
    issue: linearIssue({
      description,
      comments: linearComments(comments.map((body, i) => ({ id: `c${i}`, body })))
    })
  }
})

describe('linear tools over MCP', () => {
  let root: string
  let store: StateStore
  let server: LoopbackServer
  let mcp: MolylabMcp
  let keychain: Map<string, string>
  let graphql: (init: RequestInit | undefined) => Response | Promise<Response>
  let files: Map<string, Uint8Array>
  let download: (init: RequestInit | undefined) => Promise<Response> | null
  let requests: { url: string; init: RequestInit | undefined }[]
  const clients: Client[] = []

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    requests.push({ url, init })
    if (url === 'https://api.linear.app/graphql') return graphql(init)
    const file = files.get(url)
    return (
      download(init) ??
      (file ? new Response(new Uint8Array(file)) : new Response('missing', { status: 404 }))
    )
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'linear-tools-'))
    store = new StateStore(join(root, 'state.json'))
    store.update((state) => {
      assignLinear(state, 'ref-lin')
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
    keychain = new Map([['ref-lin', `Bearer ${KEY}`]])
    graphql = () => Response.json(issueWith('No images'))
    files = new Map()
    download = () => null
    requests = []
    server = new LoopbackServer()
    await server.start()
    mcp = new MolylabMcp({ server, store, sessions: {} as SessionManager })
    registerLinearTools(mcp, {
      store,
      fetchImpl,
      readSecret: async (service) => keychain.get(service) ?? null
    })
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    await Promise.all(clients.splice(0).map((client) => client.close()))
    await server.stop()
    await store.flush().catch(() => undefined)
    await rm(root, { recursive: true, force: true })
  })

  async function connect(): Promise<Client> {
    const auth = mcp.issueToken('s1', { linear: true })
    const client = new Client({ name: 'test', version: '1' })
    clients.push(client)
    await client.connect(
      new StreamableHTTPClientTransport(new URL(auth.url), {
        requestInit: { headers: { Authorization: `Bearer ${auth.token}` } }
      })
    )
    return client
  }

  interface ToolReply {
    isError: boolean
    text: string
    images: { data: string; mimeType: string }[]
  }

  async function call(name: string, args: Record<string, unknown>): Promise<ToolReply> {
    const result = await (await connect()).callTool({ name, arguments: args })
    const content = result.content as {
      type: string
      text?: string
      data?: string
      mimeType?: string
    }[]
    return {
      isError: result.isError === true,
      text: content[0].text ?? '',
      images: content
        .filter(({ type }) => type === 'image')
        .map(({ data, mimeType }) => ({ data: data ?? '', mimeType: mimeType ?? '' }))
    }
  }

  const read = (args: Record<string, unknown> = { issue: 'ENG-7' }): Promise<ToolReply> =>
    call('linear_read_issue', args)

  it('reads the ticket a key names for an orchestrator goal, or says Linear is not connected', async () => {
    const deps = {
      store,
      fetchImpl,
      readSecret: async (service: string) => keychain.get(service) ?? null
    }
    expect(await readLinearTicket(deps, 'p1', 'eng-7')).toEqual({
      provider: 'linear',
      id: 'ENG-7',
      title: 'Fix login',
      url: 'https://linear.app/acme/issue/ENG-7/fix-login'
    })
    keychain.clear()
    await expect(readLinearTicket(deps, 'p1', 'ENG-7')).rejects.toThrow(t('linear.tools.noKey'))
    await expect(readLinearTicket(deps, 'p1', 'not a key')).rejects.toThrow(
      t('linear.tools.badIssue')
    )
  })

  it('linear_read_issue returns JSON and the first 5 images; the sixth is listed with imageOverBudget and linear_image returns it', async () => {
    const pngs = [1, 2, 3, 4, 5, 6].map((n) => solidPng(n, n))
    pngs.forEach((png, i) => files.set(upload(i + 1), png))
    graphql = () =>
      Response.json(
        issueWith(`![one](${upload(1)}) ![two](${upload(2)}) ![three](${upload(3)})`, [
          `![four](${upload(4)}) ![five](${upload(5)}) ![six](${upload(6)})`
        ])
      )
    const reply = await read()
    expect(reply.isError).toBe(false)
    const view = JSON.parse(reply.text) as { id: string; images: unknown[] }
    expect(view.id).toBe('ENG-7')
    expect(view.images).toEqual([
      ...['one', 'two', 'three', 'four', 'five'].map((name, i) => ({
        name,
        url: upload(i + 1),
        shown: true
      })),
      { name: 'six', url: upload(6), shown: false, reason: t('linear.tools.imageOverBudget') }
    ])
    expect(reply.images).toEqual(
      pngs.slice(0, 5).map((png) => ({ data: png.toString('base64'), mimeType: 'image/png' }))
    )
    expect(requests.filter(({ url }) => url === upload(6))).toEqual([])

    const sixth = await call('linear_image', { url: upload(6) })
    expect(sixth.isError).toBe(false)
    expect(sixth.images).toEqual([{ data: pngs[5].toString('base64'), mimeType: 'image/png' }])
  })

  it('images over the total budget are listed with imageOverBudget in reading order', async () => {
    const big = (fill: number): Buffer => {
      const png = solidPng(1, 1)
      return Buffer.concat([png, Buffer.alloc(MAX_IMAGE_BYTES - png.length, fill)])
    }
    files.set(upload(1), big(1))
    files.set(upload(2), big(2))
    files.set(upload(3), solidPng(1, 1))
    graphql = () =>
      Response.json(issueWith(`![a](${upload(1)}) ![b](${upload(2)}) ![c](${upload(3)})`))
    expect(MAX_IMAGE_BYTES * 2).toBeGreaterThan(MAX_READ_IMAGE_BYTES)
    const reply = await read()
    const view = JSON.parse(reply.text) as { images: { shown: boolean; reason?: string }[] }
    expect(view.images.map(({ shown, reason }) => [shown, reason])).toEqual([
      [true, undefined],
      [false, t('linear.tools.imageOverBudget')],
      [false, t('linear.tools.imageOverBudget')]
    ])
    expect(reply.images).toHaveLength(1)
  })

  it('a failed image is listed with its reason, and the read still succeeds', async () => {
    files.set(upload(2), new TextEncoder().encode('<html>'))
    files.set(upload(3), solidPng(2, 2))
    graphql = () =>
      Response.json(issueWith(`![a](${upload(1)}) ![b](${upload(2)}) ![c](${upload(3)})`))
    const reply = await read()
    expect(reply.isError).toBe(false)
    const view = JSON.parse(reply.text) as { images: { shown: boolean; reason?: string }[] }
    expect(view.images.map(({ shown, reason }) => [shown, reason])).toEqual([
      [false, t('linear.tools.imageFailed')],
      [false, t('linear.tools.imageNotImage')],
      [true, undefined]
    ])
    expect(reply.images).toEqual([
      { data: solidPng(2, 2).toString('base64'), mimeType: 'image/png' }
    ])
  })

  it('every request of one call carries the same signal, and an expired deadline returns unavailable', async () => {
    files.set(upload(1), solidPng(1, 1))
    graphql = () => Response.json(issueWith(`![a](${upload(1)})`))
    await read()
    const signals = new Set(requests.map(({ init }) => init?.signal))
    expect(requests).toHaveLength(2)
    expect(signals.size).toBe(1)
    expect([...signals][0]).toBeInstanceOf(AbortSignal)

    const client = await connect()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { promise: waiting, resolve: started } = Promise.withResolvers<void>()
    graphql = () => {
      const signal = requests.at(-1)?.init?.signal
      started()
      return new Promise<never>((_, reject) =>
        signal?.addEventListener('abort', () => reject(signal.reason))
      )
    }
    const pending = client.callTool({ name: 'linear_read_issue', arguments: { issue: 'ENG-7' } })
    await waiting
    await vi.advanceTimersByTimeAsync(LINEAR_CALL_DEADLINE_MS)
    const result = await pending
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([{ type: 'text', text: t('linear.tools.unavailable') }])
  })

  it('a deadline that expires while images download returns unavailable', async () => {
    expect(LINEAR_CALL_DEADLINE_MS).toBe(40_000)
    const client = await connect()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { promise: waiting, resolve: started } = Promise.withResolvers<void>()
    graphql = () => Response.json(issueWith(`![a](${upload(1)})`))
    download = (init) => {
      started()
      return new Promise<never>((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      )
    }
    const pending = client.callTool({ name: 'linear_read_issue', arguments: { issue: 'ENG-7' } })
    await waiting
    await vi.advanceTimersByTimeAsync(LINEAR_CALL_DEADLINE_MS)
    const result = await pending
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([{ type: 'text', text: t('linear.tools.unavailable') }])
  })

  it.each([
    ['AUTHENTICATION_ERROR', 'no', t('linear.tools.keyRejected')],
    ['FORBIDDEN', 'Not in team', t('linear.tools.forbidden', { message: 'Not in team' })],
    ['RATELIMITED', 'slow down', t('linear.tools.busy')],
    [
      'INVALID_INPUT',
      'Entity not found',
      t('linear.tools.refused', { message: 'Entity not found' })
    ]
  ])('%s returns its message as an error result', async (code, message, expected) => {
    graphql = () => Response.json({ errors: [{ message, extensions: { code } }] }, { status: 400 })
    expect(await read()).toMatchObject({ isError: true, text: expected })
  })

  it('a bare 403 returns forbidden without a dangling message', async () => {
    graphql = () => new Response('', { status: 403 })
    expect(await read()).toMatchObject({ isError: true, text: t('linear.tools.forbiddenBare') })
  })

  it('an unreachable API returns unavailable, and a bad issue reaches no API', async () => {
    graphql = () => new Response('<html>', { status: 502 })
    expect(await read()).toMatchObject({ isError: true, text: t('linear.tools.unavailable') })
    requests = []
    expect(await read({ issue: 'not an issue' })).toMatchObject({
      isError: true,
      text: t('linear.tools.badIssue')
    })
    expect(requests).toEqual([])
  })

  it('linear_team validates its team and is a read command in the Linear area', async () => {
    for (const team of ['', 'x'.repeat(101)]) {
      expect((await call('linear_team', { team })).isError).toBe(true)
    }
    expect(requests).toEqual([])
    graphql = () =>
      Response.json({
        data: {
          team: {
            id: UUID,
            key: 'ENG',
            name: 'Engineering',
            states: { nodes: [], pageInfo: { hasNextPage: false } },
            members: { nodes: [], pageInfo: { hasNextPage: false } }
          },
          labels: { nodes: [], pageInfo: { hasNextPage: true } }
        }
      })
    const result = await call('linear_team', { team: UUID })
    expect(result.isError).toBe(false)
    expect(JSON.parse(result.text)).toMatchObject({ key: 'ENG', labelsMore: true })
    const command = mcp.commands
      .visible({
        callerSessionId: 's1',
        spaceId: store.get().spaces[0].id,
        linear: true,
        jira: false
      })
      .find(({ name }) => name === 'linear_team')
    expect(command).toMatchObject({ access: 'read', area: 'linear' })
  })

  it('linear_unrelate is a write command and dispatches the relation deletion', async () => {
    const command = mcp.commands
      .visible({
        callerSessionId: 's1',
        spaceId: store.get().spaces[0].id,
        linear: true,
        jira: false
      })
      .find(({ name }) => name === 'linear_unrelate')
    expect(command).toMatchObject({ access: 'write', area: 'linear' })
    graphql = (init) => {
      const { query, variables } = JSON.parse(String(init?.body))
      if (query.includes('query Relations')) {
        expect(variables).toEqual({ id: 'ENG-7', other: 'ENG-8' })
        return Response.json({
          data: {
            issue: {
              id: UUID,
              relations: {
                nodes: [{ id: 'relation-1', type: 'blocks', target: { id: 'other-id' } }],
                pageInfo: { hasNextPage: false }
              },
              inverseRelations: { nodes: [], pageInfo: { hasNextPage: false } }
            },
            other: { id: 'other-id' }
          }
        })
      }
      expect(query).toContain('issueRelationDelete(id: $id)')
      expect(variables).toEqual({ id: 'relation-1' })
      return Response.json({ data: { issueRelationDelete: { success: true } } })
    }
    const result = await call('linear_unrelate', {
      issue: 'ENG-7',
      type: 'blocks',
      other: 'ENG-8'
    })
    expect(result.isError).toBe(false)
    expect(JSON.parse(result.text)).toEqual({ success: true })
    expect(requests).toHaveLength(2)
  })

  it('linear_find_issues refuses count 0 and 51, and returns the shaped page', async () => {
    const tooLong = (length: number): string => 'x'.repeat(length)
    for (const input of [
      { count: 0 },
      { count: 51 },
      { query: tooLong(201) },
      { team: tooLong(101) },
      { status: tooLong(101) },
      { cursor: tooLong(501) }
    ]) {
      const refused = await call('linear_find_issues', input)
      expect(refused.isError).toBe(true)
    }
    expect(requests).toEqual([])
    graphql = () =>
      Response.json({
        data: {
          result: {
            nodes: [
              {
                identifier: 'ENG-7',
                title: 'Fix login',
                url: 'https://linear.app/acme/issue/ENG-7',
                priorityLabel: 'High',
                updatedAt: '2026-11-01T00:00:00.000Z',
                state: { name: 'Todo' },
                team: { key: 'ENG' },
                assignee: { name: 'Ann' }
              }
            ],
            pageInfo: { hasNextPage: true, endCursor: 'next-1' }
          }
        }
      })
    const reply = await call('linear_find_issues', { query: 'login' })
    expect(reply.isError).toBe(false)
    expect(JSON.parse(reply.text)).toEqual({
      issues: [
        {
          id: 'ENG-7',
          title: 'Fix login',
          status: 'Todo',
          team: 'ENG',
          assignee: 'Ann',
          priority: 'High',
          url: 'https://linear.app/acme/issue/ENG-7',
          updatedAt: '2026-11-01T00:00:00.000Z'
        }
      ],
      nextCursor: 'next-1'
    })
    const body = JSON.parse(String(requests[0].init?.body)) as { variables: { first: number } }
    expect(body.variables.first).toBe(20)
  })

  const UUID = '00000000-0000-4000-8000-00000000000a'
  const writeReplies: Record<string, unknown> = {
    CreateIssue: {
      issueCreate: { issue: { identifier: 'ENG-9', url: 'https://linear.app/acme/issue/ENG-9' } }
    },
    UpdateIssue: {
      issueUpdate: {
        issue: {
          identifier: 'ENG-7',
          url: 'https://linear.app/acme/issue/ENG-7',
          state: { name: 'Done' }
        }
      }
    },
    Comment: {
      commentCreate: { comment: { id: 'comment-1', url: 'https://linear.app/acme/issue/ENG-7#c1' } }
    },
    Relate: {
      issueRelationCreate: {
        issueRelation: {
          id: 'relation-1',
          issue: { url: 'https://linear.app/acme/issue/ENG-7' },
          relatedIssue: { url: 'https://linear.app/acme/issue/ENG-8' }
        }
      }
    },
    Attach: {
      attachmentLinkURL: {
        attachment: { id: 'attachment-1', url: 'https://github.com/acme/repo/pull/1' }
      }
    }
  }
  const opOf = (init: RequestInit | undefined): string =>
    /mutation (\w+)/.exec((JSON.parse(String(init?.body)) as { query: string }).query)?.[1] ?? ''

  const ownCommentTools = ['linear_edit_comment', 'linear_delete_comment'] as const

  it.each(ownCommentTools)('%s checks ownership in one query before writing', async (name) => {
    graphql = (init) => {
      const { query, variables } = JSON.parse(String(init?.body))
      expect(variables.id).toBe(UUID)
      if (query.includes('query CommentAuthor')) {
        expect(query).toContain('viewer { id }')
        expect(query).toContain('comment(id: $id) { user { id } }')
        return Response.json({ data: { viewer: { id: 'me' }, comment: { user: { id: 'me' } } } })
      }
      if (name === 'linear_edit_comment') {
        expect(query).toContain('commentUpdate(id: $id, input: $input)')
        expect(variables).toEqual({ id: UUID, input: { body: 'Corrected' } })
        return Response.json({
          data: { commentUpdate: { comment: { id: UUID, url: 'https://linear.app/c' } } }
        })
      }
      expect(query).toContain('commentDelete(id: $id)')
      expect(variables).toEqual({ id: UUID })
      return Response.json({ data: { commentDelete: { success: true } } })
    }
    const result = await call(name, { id: UUID, body: 'Corrected' })
    expect(result.isError).toBe(false)
    expect(JSON.parse(result.text)).toEqual(
      name === 'linear_edit_comment' ? { id: UUID, url: 'https://linear.app/c' } : { success: true }
    )
    expect(requests).toHaveLength(2)
  })

  it.each(ownCommentTools)(
    '%s refuses other authors, integrations and missing comments without writing',
    async (name) => {
      for (const comment of [{ user: { id: 'other' } }, { user: null }, null]) {
        requests.length = 0
        graphql = () => Response.json({ data: { viewer: { id: 'me' }, comment } })
        const result = await call(name, { id: UUID, body: 'Corrected' })
        expect(result.isError).toBe(true)
        expect(result.text).toBe(t('linear.tools.notYourComment'))
        expect(requests).toHaveLength(1)
      }
    }
  )

  it.each(ownCommentTools)(
    '%s treats missing ownership fields as an invalid read',
    async (name) => {
      for (const data of [{ viewer: { id: 'me' } }, { viewer: { id: 'me' }, comment: {} }]) {
        requests.length = 0
        graphql = () => Response.json({ data })
        const result = await call(name, { id: UUID, body: 'Corrected' })
        expect(result.isError).toBe(true)
        expect(result.text).toBe(t('linear.tools.unavailable'))
        expect(requests).toHaveLength(1)
      }
    }
  )

  it.each(ownCommentTools)('%s validates UUIDs before any request', async (name) => {
    for (const id of ['comment-1', '', 'ENG-7']) {
      expect((await call(name, { id, body: 'Corrected' })).isError).toBe(true)
    }
    expect(requests).toHaveLength(0)
  })

  it('edit validates its body and describes replacement of uploaded images', async () => {
    for (const body of ['', 'x'.repeat(65_001)])
      expect((await call('linear_edit_comment', { id: UUID, body })).isError).toBe(true)
    expect(requests).toHaveLength(0)
    const tools = (await (await connect()).listTools()).tools
    expect(tools.find(({ name }) => name === 'linear_edit_comment')?.description).toContain(
      'including images uploaded by linear_comment'
    )
  })

  it.each(ownCommentTools)(
    '%s distinguishes failed ownership reads from uncertain writes',
    async (name) => {
      graphql = () => {
        throw new Error('lost')
      }
      expect((await call(name, { id: UUID, body: 'Corrected' })).text).toBe(
        t('linear.tools.unavailable')
      )
      for (const reply of ['lost', 'malformed', 'missing', 'false']) {
        requests.length = 0
        graphql = (init) => {
          const { query } = JSON.parse(String(init?.body))
          if (query.includes('query CommentAuthor'))
            return Response.json({
              data: { viewer: { id: 'me' }, comment: { user: { id: 'me' } } }
            })
          if (reply === 'lost') throw new Error('lost')
          if (reply === 'malformed') return new Response('{')
          return Response.json({
            data:
              reply === 'missing'
                ? {}
                : {
                    commentUpdate: { comment: null },
                    commentDelete: { success: false }
                  }
          })
        }
        const result = await call(name, { id: UUID, body: 'Corrected' })
        expect(result.isError).toBe(true)
        expect(result.text).toBe(t('linear.tools.writeUnknown'))
        expect(requests).toHaveLength(2)
      }
    }
  )

  it('each write tool returns id and url', async () => {
    graphql = (init) => Response.json({ data: writeReplies[opOf(init)] })
    const writes: [string, Record<string, unknown>, Record<string, unknown>][] = [
      [
        'linear_create_issue',
        { team: UUID, title: 'Fix login' },
        { id: 'ENG-9', url: 'https://linear.app/acme/issue/ENG-9' }
      ],
      [
        'linear_update_issue',
        { issue: 'ENG-7', title: 'Fix login' },
        { id: 'ENG-7', url: 'https://linear.app/acme/issue/ENG-7', status: 'Done' }
      ],
      [
        'linear_comment',
        { issue: 'ENG-7', body: 'Done' },
        { id: 'comment-1', url: 'https://linear.app/acme/issue/ENG-7#c1' }
      ],
      [
        'linear_relate',
        { issue: 'ENG-7', type: 'blocks', other: 'ENG-8' },
        { id: 'relation-1', url: 'https://linear.app/acme/issue/ENG-7' }
      ],
      [
        'linear_attach_link',
        { issue: 'ENG-7', url: 'https://github.com/acme/repo/pull/1' },
        { id: 'attachment-1', url: 'https://github.com/acme/repo/pull/1' }
      ]
    ]
    for (const [name, args, expected] of writes) {
      const reply = await call(name, args)
      expect(reply.isError).toBe(false)
      expect(JSON.parse(reply.text)).toEqual(expected)
    }
    expect(requests).toHaveLength(writes.length)
  })

  it.each([
    ['linear_create_issue', { team: UUID, title: 'Fix login' }, 'CreateIssue'],
    ['linear_comment', { issue: 'ENG-7', body: 'Done' }, 'Comment']
  ] as const)(
    '%s repeats parsed inputs across requests and expires them',
    async (name, args, op) => {
      graphql = (init) => Response.json({ data: writeReplies[opOf(init)] })
      const client = await connect()
      vi.useFakeTimers({ toFake: ['Date'] })
      const invoke = (input: Record<string, unknown> = args): ReturnType<Client['callTool']> =>
        client.callTool({ name, arguments: input })
      const first = await invoke()
      expect(first.isError).not.toBe(true)
      const value = JSON.parse((first.content as { text: string }[])[0].text)
      const reversed = Object.fromEntries(Object.entries(args).reverse())
      const repeated = await invoke(reversed)
      expect(repeated.content).toEqual([
        { type: 'text', text: JSON.stringify({ ...value, repeated: true }) }
      ])
      expect(requests.filter(({ init }) => opOf(init) === op)).toHaveLength(1)
      const description = (await client.listTools()).tools.find(
        (tool) => tool.name === name
      )?.description
      expect(description).toContain('10 minutes')
      expect(description).toContain('repeated: true')
      await invoke({
        ...args,
        ...('body' in args ? { body: 'Different' } : { title: 'Different' })
      })
      expect(requests.filter(({ init }) => opOf(init) === op)).toHaveLength(2)
      vi.setSystemTime(Date.now() + DUPLICATE_WINDOW_MS)
      expect((await invoke()).content).toEqual(first.content)
      expect(requests.filter(({ init }) => opOf(init) === op)).toHaveLength(3)
      mcp.revoke('s1')
      const replacement = await connect()
      expect((await replacement.callTool({ name, arguments: args })).content).toEqual(first.content)
      expect(requests.filter(({ init }) => opOf(init) === op)).toHaveLength(4)
    }
  )

  it.each(['linear_create_issue', 'linear_comment'])(
    '%s retries an unconfirmed write instead of remembering it',
    async (name) => {
      const client = await connect()
      const args =
        name === 'linear_comment'
          ? { issue: 'ENG-7', body: 'Done' }
          : { team: UUID, title: 'Fix login' }
      graphql = () => {
        throw new TypeError('connection lost')
      }
      expect((await client.callTool({ name, arguments: args })).isError).toBe(true)
      graphql = (init) => Response.json({ data: writeReplies[opOf(init)] })
      const result = await client.callTool({ name, arguments: args })
      expect(result.isError).not.toBe(true)
      expect(JSON.parse((result.content as { text: string }[])[0].text)).not.toHaveProperty(
        'repeated'
      )
      expect(requests).toHaveLength(2)
    }
  )

  it('linear_comment with files uploads from the task worktree and embeds them', async () => {
    const worktree = join(root, 'tree')
    await mkdir(worktree)
    await writeFile(join(worktree, 'shot.png'), solidPng(1, 1))
    store.update((state) => {
      state.tasks[0].worktreePath = worktree
    })
    download = () => Promise.resolve(new Response(null, { status: 200 }))
    graphql = (init) => {
      const op = opOf(init)
      return Response.json(
        op === 'FileUpload'
          ? {
              data: {
                fileUpload: {
                  uploadFile: {
                    uploadUrl: 'https://store.example/put',
                    assetUrl: upload(9),
                    headers: []
                  }
                }
              }
            }
          : { data: writeReplies[op] }
      )
    }
    const reply = await call('linear_comment', {
      issue: 'ENG-7',
      body: 'Shot',
      files: ['shot.png']
    })
    expect(reply.isError).toBe(false)
    const comment = requests.find(
      ({ url, init }) => url === 'https://api.linear.app/graphql' && opOf(init) === 'Comment'
    )
    const body = (
      JSON.parse(String(comment?.init?.body)) as { variables: { input: { body: string } } }
    ).variables.input.body
    expect(body).toBe(`Shot\n\n![shot.png](${upload(9)})`)
    const outside = await call('linear_comment', { issue: 'ENG-7', body: 'x', files: ['../x.png'] })
    expect(outside).toMatchObject({
      isError: true,
      text: t('linear.tools.fileOutside', { path: '../x.png' })
    })
  })

  it('a forbidden reply returns the forbidden message', async () => {
    graphql = () =>
      Response.json({ errors: [{ message: 'Not in team', extensions: { code: 'FORBIDDEN' } }] })
    expect(await call('linear_comment', { issue: 'ENG-7', body: 'Done' })).toMatchObject({
      isError: true,
      text: t('linear.tools.forbidden', { message: 'Not in team' })
    })
  })

  it('a deadline that expires during the mutation returns writeUnknown', async () => {
    const client = await connect()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { promise: waiting, resolve: started } = Promise.withResolvers<void>()
    graphql = (init) => {
      started()
      return new Promise<never>((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      )
    }
    const pending = client.callTool({
      name: 'linear_comment',
      arguments: { issue: 'ENG-7', body: 'Done' }
    })
    await waiting
    await vi.advanceTimersByTimeAsync(LINEAR_CALL_DEADLINE_MS)
    const result = await pending
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([{ type: 'text', text: t('linear.tools.writeUnknown') }])
  })

  it('a session lists linear_read_issue, its key is removed, and the next call returns noKey', async () => {
    const client = await connect()
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['linear_read_issue', 'linear_image'])
    )
    keychain.delete('ref-lin')
    expect(await read()).toMatchObject({ isError: true, text: t('linear.tools.noKey') })
  })

  it("no result, error or console call holds lin_api_test-1, also when Linear's error echoes it", async () => {
    const consoleCalls = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method)
    )
    files.set(upload(1), solidPng(1, 1))
    const replies: ToolReply[] = []
    graphql = () => Response.json(issueWith(`![a](${upload(1)})`))
    replies.push(await read())
    for (const code of ['FORBIDDEN', 'INVALID_INPUT']) {
      graphql = () =>
        Response.json({
          errors: [{ message: `Bad Authorization: Bearer ${KEY} (${KEY})`, extensions: { code } }]
        })
      replies.push(await read())
    }
    replies.push(await call('linear_image', { url: 'https://example.com/a.png' }))
    for (const reply of replies) expect(JSON.stringify(reply)).not.toContain(KEY)
    expect(replies[1].text).toContain('[key]')
    for (const spy of consoleCalls)
      for (const args of spy.mock.calls) expect(JSON.stringify(args)).not.toContain(KEY)
    expect(requests.filter(({ url }) => url === upload(1))).toHaveLength(1)
    expect(
      requests.every(({ init }) => new Headers(init?.headers).get('Authorization') === KEY)
    ).toBe(true)
  })
})
