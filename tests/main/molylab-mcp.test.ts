import { request } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest'
import { RequestError } from '@agentclientprotocol/sdk'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { LoopbackServer } from '../../src/main/comms/loopback-server'
import {
  Messenger,
  envelope,
  registerMessagingTools,
  turnEndReport
} from '../../src/main/comms/messenger'
import { WithImages } from '../../src/main/comms/command-registry'
import { MolylabMcp } from '../../src/main/comms/molylab-mcp'
import { StateStore } from '../../src/main/store'
import { SessionManager } from '../../src/main/agents/session-manager'
import { PromptImageStash } from '../../src/main/agents/prompt-images'
import { sessionOf, taskOf } from '../fixtures/session'
import { ControlledAgent } from '../fixtures/controlled-agent'
import type { LaunchDeps } from '../../src/main/launch'
import { transferPrompt } from '../../src/main/accounts/switch-account'
import { DUPLICATE_WINDOW_MS, MAX_MESSAGES_PER_MINUTE } from '../../src/main/comms/guard'
import { taskPreamble } from '../../src/main/finish/merge-policy'
import { sessionLabel } from '../../src/main/session-label'
import { en } from '../../src/renderer/src/strings/en'
import { t } from '../../src/renderer/src/strings/t'
import type { AgentKind, ChatItem } from '../../src/shared/types'

vi.mock('../../src/main/agents/acp-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/agents/acp-session')>()),
  AcpSession: (await import('../fixtures/controlled-agent')).ControlledAgent
}))

vi.mock('electron', () => ({ app: { getPath: () => '/app/data' } }))
let root: string
let server: LoopbackServer
let mcp: MolylabMcp
let messenger: Messenger
let store: StateStore
let sessions: SessionManager
const clients: Client[] = []

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'molylab-mcp-'))
  store = new StateStore(join(root, 'state.json'))
  store.update((state) => {
    const space = state.spaces[0]
    state.spaces.push({ ...space, id: 'other' })
    state.projects = [space.id, 'other'].map((spaceId, i) => ({
      id: `p${i}`,
      spaceId,
      name: 'Repo',
      slug: `repo${i}`,
      repoPath: root,
      secrets: [],
      overrides: {}
    }))
    state.tasks = [
      taskOf('t0', { projectId: 'p0', worktreePath: root }),
      taskOf('t1', { projectId: 'p1', worktreePath: root })
    ]
    state.sessions = [
      sessionOf('a', { taskId: 't0' }),
      sessionOf('b', { taskId: 't0', agent: 'codex', spawnedBySessionId: 'a' }),
      sessionOf('foreign', { taskId: 't1' })
    ]
  })
  const launchDeps: Partial<LaunchDeps> = {
    baseEnv: {},
    hasRemote: async () => true,
    worktreeGitDirs: async () => null,
    repoBaseRef: async () => 'refs/heads/main',
    readAccountConfig: async () => ({ file: '', names: [] })
  }
  sessions = new SessionManager({
    nodeRunner: process.execPath,
    agentLogs: { target: async () => null, remove: async () => {} },
    images: new PromptImageStash(join(root, 'prompt-images')),
    launchDeps,
    isOnline: () => true,
    memoryUsedPct: async () => 0,
    store,
    pathValue: async () => '',
    worktreeRoot: root,
    handoffsDir: root,
    emit: () => {},
    notifier: { notify: () => {} },
    gitEnv: async () => ({})
  })
  server = new LoopbackServer()
  await server.start()
  mcp = new MolylabMcp({ server, store, sessions })
  messenger = new Messenger({
    store,
    sessions,
    limits: { snapshot: () => null, exhaustedUntil: () => null }
  })
  registerMessagingTools(mcp, messenger)
  launchDeps.molylabMcp = mcp
})
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()))
  messenger?.dispose()
  await sessions?.shutdown()
  await server?.stop()
  ControlledAgent.reset()
  vi.useRealTimers()
  vi.restoreAllMocks()
  await store.flush().catch(() => undefined)
  await rm(root, { recursive: true, force: true })
})
function statusOf(url: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('error', reject)
    req.end()
  })
}
async function connect(auth = mcp.issueToken('a')): Promise<Client> {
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
  args: Record<string, unknown> = {},
  client?: Client
): Promise<unknown> {
  const result = await (client ?? (await connect())).callTool({ name, arguments: args })
  const content = result.content as { type: string; text: string }[]
  return result.isError ? content[0].text : JSON.parse(content[0].text)
}
it('list_sessions shows only the caller’s space', async () => {
  expect(await call('list_sessions')).toEqual([
    {
      id: 'a',
      label: 'New session · t0',
      agent: 'claude',
      status: 'idle',
      spawnedBySessionId: null,
      isYou: true
    },
    {
      id: 'b',
      label: 'New session · t0',
      agent: 'codex',
      status: 'idle',
      spawnedBySessionId: 'a',
      isYou: false
    }
  ])
})
it('read_session hides foreign and unknown sessions', async () => {
  for (const id of ['foreign', 'missing'])
    expect(await call('read_session', { id })).toBe('Session not found')
})
it('read_session returns bounded transcript text without opening the session', async () => {
  const open = vi.spyOn(sessions, 'openSession')
  vi.spyOn(sessions, 'transcriptSnapshot').mockReturnValue(
    Array.from({ length: 105 }, (_, i) => ({
      kind: 'agent',
      id: String(i),
      turnId: 'turn',
      content: [{ type: 'text', text: `reply ${i}` }]
    }))
  )
  const result = await call('read_session', { id: 'b' })
  expect(result).toMatchObject({
    id: 'b',
    label: 'New session · t0',
    status: 'idle',
    lastAgentMessage: 'reply 104'
  })
  expect(result).toHaveProperty(
    'items',
    Array.from({ length: 20 }, (_, i) => ({ kind: 'agent', text: `reply ${85 + i}` }))
  )
  expect(await call('read_session', { id: 'b', limit: 1 })).toHaveProperty('items', [
    { kind: 'agent', text: 'reply 104' }
  ])
  expect(open).not.toHaveBeenCalled()
  expect(
    (await (await connect()).callTool({ name: 'read_session', arguments: { id: 'b', limit: 101 } }))
      .isError
  ).toBe(true)
})
it('read_session returns a long final message whole', async () => {
  const text = 'x'.repeat(50_000)
  vi.spyOn(sessions, 'transcriptSnapshot').mockReturnValue([
    { kind: 'agent', id: '1', turnId: 'turn', content: [{ type: 'text', text }] }
  ])
  expect(await call('read_session', { id: 'b' })).toHaveProperty('lastAgentMessage', text)
})
it('read_session reports history that has not been loaded', async () => {
  store.update((state) => {
    for (const session of state.sessions) {
      if (session.id === 'b') session.hasRunTurn = true
    }
  })
  expect(await call('read_session', { id: 'b' })).toMatchObject({
    lastAgentMessage: '',
    items: [
      {
        kind: 'notice',
        text: 'Earlier messages are not loaded. They load when this session is opened or runs again.'
      }
    ]
  })
})
it('rejects wrong, foreign, replaced and revoked tokens, and a bad Host', async () => {
  const a = mcp.issueToken('a')
  const b = mcp.issueToken('b')
  expect(
    await statusOf(a.url, { Authorization: `Bearer ${randomBytes(32).toString('base64url')}` })
  ).toBe(401)
  expect(await statusOf(b.url, { Authorization: `Bearer ${a.token}` })).toBe(401)
  expect(await statusOf(a.url, { Authorization: `Bearer ${a.token}`, Host: 'evil.example' })).toBe(
    403
  )
  expect(
    await statusOf(`http://127.0.0.1:${server.port}/mcp/%E0`, {
      Authorization: `Bearer ${a.token}`
    })
  ).toBe(401)
  mcp.issueToken('a')
  expect(await statusOf(a.url, { Authorization: `Bearer ${a.token}` })).toBe(401)
  mcp.revoke('b')
  expect(await statusOf(b.url, { Authorization: `Bearer ${b.token}` })).toBe(401)
})
it('serves a session missing from the state in the space its token is bound to, until revoked', async () => {
  const auth = mcp.issueToken('probe', { spaceId: 'other' })
  const listed = (await call('list_sessions', {}, await connect(auth))) as { id: string }[]
  expect(listed.map(({ id }) => id)).toEqual(['foreign'])
  mcp.revoke('probe')
  expect(await statusOf(auth.url, { Authorization: `Bearer ${auth.token}` })).toBe(401)
})
it('keeps tokens out of captured console output and persisted state', async () => {
  const output = ['log', 'warn', 'error', 'info', 'debug'].map((name) =>
    vi.spyOn(console, name as 'log').mockImplementation(() => {})
  )
  const auth = mcp.issueToken('a')
  await (await connect(auth)).callTool({ name: 'list_sessions', arguments: {} })
  const leaked =
    output.some((spy) => JSON.stringify(spy.mock.calls).includes(auth.token)) ||
    JSON.stringify(store.get()).includes(auth.token)
  expect(leaked).toBe(false)
})

it('accepts localhost with the assigned port and rejects other ports and missing credentials', async () => {
  const auth = mcp.issueToken('a')
  const port = new URL(auth.url).port
  const headers = { Authorization: `Bearer ${auth.token}` }
  expect(await statusOf(auth.url, { ...headers, Host: `localhost:${port}` })).toBe(405)
  expect(await statusOf(auth.url, { ...headers, Host: 'localhost:1' })).toBe(403)
  expect(await statusOf(auth.url)).toBe(401)
  expect(await statusOf(auth.url, { Authorization: 'Basic invalid' })).toBe(401)
})

it('read_session keeps the latest agent message even outside the requested item window', async () => {
  vi.spyOn(sessions, 'transcriptSnapshot').mockReturnValue([
    { kind: 'agent', id: 'a', turnId: 'turn', content: [{ type: 'text', text: 'Finished' }] },
    { kind: 'turn-end', id: 'e', turnId: 'turn', stopReason: 'end_turn' },
    { kind: 'notice', id: 'n', turnId: null, text: 'Stopped' }
  ])
  expect(await call('read_session', { id: 'b', limit: 1 })).toMatchObject({
    lastAgentMessage: 'Finished',
    items: [{ kind: 'turn-end', text: 'end_turn' }]
  })
})

it('rejects the old token after an adapter restart and accepts the replacement', async () => {
  const issued = vi.spyOn(mcp, 'issueToken')
  await sessions.openSession('a')
  const first = issued.mock.results[0].value as { url: string; token: string }
  await connect(first)
  await sessions.restartSession('a')
  expect(await statusOf(first.url, { Authorization: `Bearer ${first.token}` })).toBe(401)
  expect(issued).toHaveBeenCalledTimes(2)
  const second = issued.mock.results[1].value as { url: string; token: string }
  expect((await (await connect(second)).listTools()).tools.map(({ name }) => name)).toEqual([
    'list_sessions',
    'read_session',
    'send_message',
    'create_task',
    'create_session',
    'wait_for_session'
  ])
  await sessions.shutdown()
  expect(await statusOf(second.url, { Authorization: `Bearer ${second.token}` })).toBe(401)
})

it('registers messaging, spawning and wait schemas and scopes their calls', async () => {
  expect(await call('send_message', { to: 'b', text: 'note', wake: false })).toEqual({
    delivered: true,
    startedTurn: false
  })
  expect(await call('send_message', { to: 'foreign', text: 'note', wake: false })).toBe(
    'Session not found'
  )
  expect(await call('create_session', { agent: 'codex', taskId: 't1', prompt: 'x' })).toBe(
    'Worktree not found'
  )
  expect(await call('wait_for_session', { id: 'b', timeoutSec: 600 })).toEqual({
    status: 'idle',
    finalMessage: null
  })
  const client = await connect()
  expect(
    (
      await client.callTool({
        name: 'create_task',
        arguments: { title: 'x', agent: 'invalid', prompt: 'x' }
      })
    ).isError
  ).toBe(true)
  expect(
    (
      await client.callTool({
        name: 'send_message',
        arguments: { to: 'b', text: 'x', wake: 'yes' }
      })
    ).isError
  ).toBe(true)
  const child = await call('create_session', {
    agent: 'codex',
    prompt: 'HOLD',
    model: 'small',
    effort: 'high'
  })
  expect(child).toMatchObject({ sessionId: expect.any(String), queued: false })
})

it('no agent-facing text mentions accounts or usage limits', async () => {
  store.update((state) => {
    state.aiAccounts = [
      {
        id: 'other',
        vendor: 'codex',
        label: 'Codex private profile',
        configDir: '/other',
        email: null,
        createdAt: '2026-01-01T00:00:00Z'
      }
    ]
    state.sessions[1] = sessionOf('b', {
      taskId: 't0',
      agent: 'codex',
      spawnedBySessionId: 'a',
      accountId: 'other',
      pausedUntil: '2099-01-01T00:00:00Z',
      limitHit: {
        limitId: 'other',
        at: '2030-01-01T00:00:00.000Z',
        window: null,
        resetsAt: '2099-01-01T00:00:00Z',
        estimated: false,
        error: 'Usage limit hit; resets at 2099-01-01'
      }
    })
  })
  const items: ChatItem[] = [
    { kind: 'user', id: 'u', turnId: 't', content: [{ type: 'text', text: 'Fix parser' }] },
    { kind: 'thought', id: 'h', turnId: 't', content: [{ type: 'text', text: 'Inspect parser' }] },
    {
      kind: 'tool',
      id: 'x',
      turnId: 't',
      title: 'Read',
      toolName: 'read',
      status: 'completed',
      startedAt: '',
      content: [],
      output: 'Parser source'
    },
    { kind: 'agent', id: 'r', turnId: 't', content: [{ type: 'text', text: 'Parser updated' }] },
    { kind: 'turn-end', id: 'e', turnId: 't', stopReason: 'end_turn' },
    {
      kind: 'notice',
      id: 'n',
      turnId: null,
      text: 'Now on Codex private profile. Account usage limit reached.'
    }
  ]
  vi.spyOn(sessions, 'transcriptSnapshot').mockReturnValue(items)
  const enqueue = vi.spyOn(sessions, 'enqueue').mockResolvedValue({ queued: true })
  vi.spyOn(sessions, 'createTask').mockResolvedValue({
    task: store.get().tasks[0],
    session: store.get().sessions[1]
  })
  vi.spyOn(sessions, 'createSession').mockResolvedValue({ session: store.get().sessions[1] })
  const { tools } = await (await connect()).listTools()
  expect(tools.map(({ name }) => name)).toEqual([
    'list_sessions',
    'read_session',
    'send_message',
    'create_task',
    'create_session',
    'wait_for_session'
  ])
  const results = [
    await call('list_sessions'),
    await call('read_session', { id: 'b' }),
    await call('create_task', {
      title: 'Review parser',
      agent: 'codex',
      prompt: 'Review parser'
    }),
    await call('create_session', { agent: 'claude', prompt: 'Check parser' }),
    await call('wait_for_session', { id: 'b', timeoutSec: 1 })
  ]
  for (let i = 0; i < MAX_MESSAGES_PER_MINUTE; i++)
    results.push(await call('send_message', { to: 'b', text: `Review step ${i}`, wake: false }))
  results.push(
    await call('create_task', { title: 'Review again', agent: 'codex', prompt: 'Review again' }),
    await call('create_session', { agent: 'claude', prompt: 'Check again' })
  )
  expect(results.at(-1)).toEqual(t('comms.throttled', { limit: MAX_MESSAGES_PER_MINUTE }))
  const errors: Record<AgentKind, Record<string, string>[]> = {
    claude: [{ errorKind: 'rate_limit' }, { errorKind: 'authentication_failed' }],
    codex: [{ codexErrorInfo: 'usageLimitExceeded' }, { codexErrorInfo: 'unauthorized' }],
    grok: []
  }
  const reports = store
    .get()
    .sessions.filter(({ id }) => id === 'a' || id === 'b')
    .flatMap((session) => {
      const label = sessionLabel(store.get(), session.id)
      return [
        turnEndReport(label, session.id, session.agent, {
          started: true,
          error: null,
          finalMessage: 'Parser updated'
        }),
        ...errors[session.agent].map((data) =>
          turnEndReport(label, session.id, session.agent, {
            error: new RequestError(-32603, 'Account usage limit reached; resets at 18:00', data),
            started: true,
            finalMessage: ''
          })
        )
      ].map((report) => envelope({ id: session.id, label, taskTitle: 't0' }, report))
    })
  const texts = [
    ...Object.values(en.prompts),
    transferPrompt({
      taskTitle: 'Fix parser',
      branch: 'moly/t0',
      baseRef: 'main',
      summary: 'Parser updated'
    }),
    ...(['manual', 'pr', 'pr-auto', 'direct'] as const).map((policy) =>
      taskPreamble({
        policy,
        hasRemote: true,
        bringsIntoLocalFolder: true,
        defaultBranch: 'main',
        branch: 'moly/t0'
      })
    ),
    ...[true, false].map((bringsIntoLocalFolder) =>
      taskPreamble({
        policy: 'pr',
        hasRemote: false,
        bringsIntoLocalFolder,
        defaultBranch: 'main',
        branch: 'moly/t0'
      })
    ),
    JSON.stringify(tools),
    ...results.map((result) => JSON.stringify(result)),
    ...enqueue.mock.calls.map(([, input]) => input.text),
    ...reports
  ]
  for (const text of texts) {
    expect
      .soft(text)
      .not.toMatch(/account|usage|another agent|rate[\s-]+limit|limit[\s-]+hit|resets[\s-]+at/i)
    for (const label of ['Codex private profile', t('accounts.defaultLogin')])
      expect.soft(text.toLowerCase()).not.toContain(label.toLowerCase())
  }
})

it('a tool whose available returns false is not listed and cannot be called for that session', async () => {
  mcp.registerTool('hidden', {}, async () => 'x', 'hidden', { available: () => false })
  const client = await connect()
  expect((await client.listTools()).tools.map(({ name }) => name)).not.toContain('hidden')
  const result = await client.callTool({ name: 'hidden', arguments: {} })
  expect(result.isError).toBe(true)
})
it('a session issued with linear keeps listing and calling a linear-only tool; one issued without never sees it', async () => {
  mcp.registerTool('linear_only', {}, async () => 'seen', 'linear only', {
    available: (ctx) => ctx.linear
  })
  const withLinear = await connect(mcp.issueToken('a', { linear: true }))
  expect((await withLinear.listTools()).tools.map(({ name }) => name)).toContain('linear_only')
  expect(await withLinear.callTool({ name: 'linear_only', arguments: {} })).toMatchObject({
    content: [{ type: 'text', text: '"seen"' }]
  })
  const without = await connect(mcp.issueToken('b'))
  expect((await without.listTools()).tools.map(({ name }) => name)).not.toContain('linear_only')
  expect((await without.callTool({ name: 'linear_only', arguments: {} })).isError).toBe(true)
  const reissued = await connect(mcp.issueToken('a'))
  expect((await reissued.listTools()).tools.map(({ name }) => name)).not.toContain('linear_only')
})
it('a WithImages result returns the JSON text block and then one image block per image', async () => {
  const images = [
    { data: 'AAAA', mimeType: 'image/png' },
    { data: 'BBBB', mimeType: 'image/gif' }
  ]
  mcp.registerTool('pictures', {}, async () => new WithImages({ n: 2 }, images), 'pictures')
  const result = await (await connect()).callTool({ name: 'pictures', arguments: {} })
  expect(result.content).toEqual([
    { type: 'text', text: '{"n":2}' },
    { type: 'image', ...images[0] },
    { type: 'image', ...images[1] }
  ])
})

it('describes worktrees while keeping the taskId input', async () => {
  const client = await connect()
  const { tools } = await client.listTools()
  expect(tools.find(({ name }) => name === 'create_task')?.description).toContain(
    'Create a worktree with its own branch'
  )
  expect(tools.find(({ name }) => name === 'create_session')?.description).toContain(
    'in a worktree'
  )
  const createSession = tools.find(({ name }) => name === 'create_session')
  for (const name of ['create_task', 'create_session'])
    expect(tools.find((tool) => tool.name === name)?.description).toContain(
      'longer than 12,000 characters'
    )
  expect(createSession?.inputSchema.properties).toHaveProperty('taskId')
  expect(Object.keys(createSession?.inputSchema.properties ?? {}).sort()).toEqual([
    'agent',
    'effort',
    'model',
    'prompt',
    'taskId'
  ])
  expect(createSession?.inputSchema.required).toContain('agent')
  expect(createSession?.description).not.toMatch(/role/i)
})

const creators = ['create_task', 'create_session'] as const

function fakeCreations(): {
  task: MockInstance<SessionManager['createTask']>
  session: MockInstance<SessionManager['createSession']>
  enqueue: MockInstance<SessionManager['enqueue']>
} {
  let count = 0
  const task = vi.spyOn(sessions, 'createTask').mockImplementation(async () => {
    const id = String(++count)
    return { task: taskOf('task-' + id), session: sessionOf('child-' + id) }
  })
  const session = vi.spyOn(sessions, 'createSession').mockImplementation(async () => ({
    session: sessionOf('child-' + ++count)
  }))
  const enqueue = vi.spyOn(sessions, 'enqueue').mockResolvedValue({ queued: true })
  return { task, session, enqueue }
}

it.each(creators)(
  '%s repeats the first result per caller and input until ten minutes',
  async (name) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const fakes = fakeCreations()
    const client = await connect()
    const other = await connect(mcp.issueToken('b'))
    const input = { title: 'Review parser', agent: 'codex', prompt: 'Review parser' }
    const first = await call(name, input, client)
    expect(first).toMatchObject({ sessionId: 'child-1', queued: true })
    if (name === 'create_task') expect(first).toHaveProperty('taskId', 'task-1')
    vi.advanceTimersByTime(DUPLICATE_WINDOW_MS - 1)
    expect(await call(name, input, client)).toEqual({
      ...(first as Record<string, unknown>),
      repeated: true
    })
    expect(fakes.enqueue).toHaveBeenCalledTimes(1)
    expect(await call(name, { ...input, prompt: 'Review another parser' }, client)).toHaveProperty(
      'sessionId',
      'child-2'
    )
    expect(await call(name, input, other)).toHaveProperty('sessionId', 'child-3')
    vi.advanceTimersByTime(1)
    expect(await call(name, input, client)).toHaveProperty('sessionId', 'child-4')
    expect(name === 'create_task' ? fakes.task : fakes.session).toHaveBeenCalledTimes(4)
    expect(fakes.enqueue).toHaveBeenCalledTimes(4)
  }
)

it.each(creators)(
  '%s repeats without spending the budget shared with send_message',
  async (name) => {
    const fakes = fakeCreations()
    const client = await connect()
    const input = { title: 'Review parser', agent: 'codex', prompt: 'Review parser' }
    const first = await call(name, input, client)
    for (let i = 0; i < MAX_MESSAGES_PER_MINUTE; i++)
      expect(await call(name, input, client)).toEqual({
        ...(first as Record<string, unknown>),
        repeated: true
      })
    for (let i = 1; i < MAX_MESSAGES_PER_MINUTE; i++)
      expect(
        await call('send_message', { to: 'b', text: String(i), wake: false }, client)
      ).toMatchObject({ delivered: true })
    expect(await call('send_message', { to: 'b', text: '1', wake: false }, client)).toMatchObject({
      delivered: false,
      reason: 'duplicate'
    })
    expect(
      await call('send_message', { to: 'b', text: 'over budget', wake: false }, client)
    ).toMatchObject({ delivered: false, reason: 'throttled' })
    expect(await call(name, { ...input, prompt: 'another' }, client)).toBe(
      t('comms.throttled', { limit: MAX_MESSAGES_PER_MINUTE })
    )
    expect(await call(name, input, client)).toEqual({
      ...(first as Record<string, unknown>),
      repeated: true
    })
    expect(name === 'create_task' ? fakes.task : fakes.session).toHaveBeenCalledTimes(1)
  }
)

it.each(creators)(
  '%s does not remember a spawn whose session exists but prompt enqueue failed',
  async (name) => {
    const fakes = fakeCreations()
    fakes.enqueue.mockRejectedValueOnce(new Error('Enqueue failed'))
    const client = await connect()
    const input = { title: 'Review parser', agent: 'codex', prompt: 'Review parser' }
    expect(await call(name, input, client)).toBe('Enqueue failed')
    const retry = await call(name, input, client)
    expect(retry).toMatchObject({ sessionId: 'child-2', queued: true })
    expect(await call(name, input, client)).toEqual({
      ...(retry as Record<string, unknown>),
      repeated: true
    })
    expect(name === 'create_task' ? fakes.task : fakes.session).toHaveBeenCalledTimes(2)
    expect(fakes.enqueue).toHaveBeenCalledTimes(2)
    expect(fakes.enqueue.mock.calls.map(([id]) => id)).toEqual(['child-1', 'child-2'])
  }
)
