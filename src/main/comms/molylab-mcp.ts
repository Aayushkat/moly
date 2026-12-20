import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  type Tool,
  type CallToolResult
} from '@modelcontextprotocol/sdk/types.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import type { AgentKind, AppState, ChatItem, Session } from '../../shared/types'
import { textOf } from '../../shared/content'
import { tEnglish } from '../../renderer/src/strings/t'
import type { SessionManager } from '../agents/session-manager'
import { sessionLabel } from '../session-label'
import { MOLYLAB_MCP_NAME } from '../space-settings'
import type { StateStore } from '../store'
import type { LoopbackServer } from './loopback-server'
import { RepeatMemory } from './repeat-memory'
import {
  CommandRegistry,
  failureText,
  type CommandAccess,
  type CommandArea,
  type DispatchOutcome
} from './command-registry'

// Claude gets a launch limit above 600 s; Codex and Grok cap at 50 s below their 60 s MCP defaults (tool_timeout_sec).
export const MAX_TOOL_WAIT_SEC = { claude: 600, codex: 50, grok: 50 } satisfies Record<
  AgentKind,
  number
>

export interface MolylabContext {
  callerSessionId: string
  spaceId: string
  linear: boolean
  jira: boolean
}

// An app on this computer connected in Settings: it reaches one space and has no session.
export interface AppContext {
  appId: string
  spaceId: string
}

export type CallerContext = MolylabContext | AppContext

export function isAppCaller(ctx: CallerContext): ctx is AppContext {
  return 'appId' in ctx
}

export function isCallerSession(ctx: CallerContext, sessionId: string): boolean {
  return !isAppCaller(ctx) && ctx.callerSessionId === sessionId
}

export function callerTask(
  state: AppState,
  ctx: MolylabContext
): AppState['tasks'][number] | undefined {
  const session = state.sessions.find(({ id }) => id === ctx.callerSessionId)
  return state.tasks.find(({ id }) => id === session?.taskId)
}

function spaceOf(state: AppState, sessionId: string): string | undefined {
  const session = state.sessions.find(({ id }) => id === sessionId)
  const task = state.tasks.find(({ id }) => id === session?.taskId)
  return state.projects.find(({ id }) => id === task?.projectId)?.spaceId
}

// A tool served only over MCP: never a command, so no script, search or CLI reaches it, and no
// checker sees it. afterReply actions run once the reply has reached the agent. Apps on this
// computer get every MCP-only tool.
export interface McpOnlyTool<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string
  description: string
  shape: Shape
  run: (
    ctx: CallerContext,
    input: z.output<z.ZodObject<Shape>>,
    signal: AbortSignal
  ) => Promise<{ result: CallToolResult; afterReply: Iterable<() => void> }>
}

interface RegisteredMcpOnlyTool extends Omit<McpOnlyTool, 'shape' | 'run'> {
  schema: z.ZodObject
  run: (ctx: CallerContext, input: unknown, signal: AbortSignal) => ReturnType<McpOnlyTool['run']>
}

export function scopedSession(state: AppState, ctx: CallerContext, id: string): Session {
  const session = state.sessions.find((session) => session.id === id)
  if (!session || session.removing || spaceOf(state, id) !== ctx.spaceId)
    throw new Error(tEnglish('comms.sessionNotFound'))
  return session
}

type ConversationItem = Exclude<ChatItem, { kind: 'notice' }>

function itemText(item: ConversationItem): string {
  switch (item.kind) {
    case 'agent':
    case 'user':
    case 'thought':
      return textOf(item.content)
    case 'tool':
      return item.output ?? item.title
    case 'turn-end':
      return item.stopReason
  }
}

export function listSessions(
  state: AppState,
  ctx: CallerContext
): {
  id: string
  label: string
  agent: Session['agent']
  status: Session['status']
  spawnedBySessionId: Session['spawnedBySessionId']
  isYou: boolean
}[] {
  return state.sessions
    .filter(({ id }) => spaceOf(state, id) === ctx.spaceId)
    .map((session) => ({
      id: session.id,
      label: sessionLabel(state, session.id),
      agent: session.agent,
      status: session.status,
      spawnedBySessionId: session.spawnedBySessionId,
      isYou: isCallerSession(ctx, session.id)
    }))
}

export function readSession(
  state: AppState,
  items: ChatItem[],
  ctx: CallerContext,
  input: { id: string; limit: number }
): {
  id: string
  label: string
  status: Session['status']
  lastAgentMessage: string
  items: { kind: ChatItem['kind']; text: string }[]
} {
  const session = scopedSession(state, ctx, input.id)
  const conversation = items.filter((item) => item.kind !== 'notice')
  const last = conversation.findLast((item) => item.kind === 'agent')
  return {
    id: session.id,
    label: sessionLabel(state, session.id),
    status: session.status,
    lastAgentMessage: last ? itemText(last) : '',
    items:
      conversation.length === 0 && session.hasRunTurn
        ? [{ kind: 'notice', text: tEnglish('comms.historyNotLoaded') }]
        : conversation
            .slice(-input.limit)
            .map((item) => ({ kind: item.kind, text: itemText(item) }))
  }
}

export function authorize(
  tokens: ReadonlyMap<string, string>,
  url: string | undefined,
  authorization: string | undefined
): string | null {
  const match = /^\/mcp\/([^/]+)$/.exec((url ?? '').split('?')[0])
  if (!match) return null
  let id: string
  try {
    id = decodeURIComponent(match[1])
  } catch (error) {
    if (error instanceof URIError) return null
    throw error
  }
  const token = tokens.get(id)
  const got = Buffer.from(authorization ?? '')
  const want = Buffer.from(`Bearer ${token}`)
  return token !== undefined && got.length === want.length && timingSafeEqual(got, want) ? id : null
}

export class MolylabMcp {
  private readonly repeats = new RepeatMemory()
  private readonly revokeListeners = new Set<(sessionId: string) => void>()
  private readonly tokens = new Map<string, string>()
  private readonly trackers = new Map<string, { linear: boolean; jira: boolean }>()
  // Sessions that exist only outside the stored state, such as the self-check's probes.
  private readonly boundSpaces = new Map<string, string>()
  readonly commands = new CommandRegistry((ctx) => this.isChecker(ctx))
  private readonly mcpOnly = new Map<string, RegisteredMcpOnlyTool>()
  private remoteTools?: {
    accepts: (name: string) => boolean
    list: (ctx: MolylabContext) => Promise<Tool[]>
    call: (
      ctx: MolylabContext,
      name: string,
      input: Record<string, unknown>,
      signal: AbortSignal,
      toolCallId: string | undefined
    ) => Promise<CallToolResult>
  }

  constructor(
    private readonly deps: {
      server: Pick<LoopbackServer, 'port' | 'route'>
      store: Pick<StateStore, 'get'>
      sessions: Pick<SessionManager, 'transcriptSnapshot'>
    }
  ) {
    deps.server.route('/mcp/', (req, res) => {
      void this.handle(req, res).catch((error: unknown) => {
        console.error('Serving a molylab MCP request failed', error)
        if (!res.headersSent) res.writeHead(500).end(tEnglish('comms.requestFailed'))
        else res.end()
      })
    })
    this.commands.add({
      name: 'list_sessions',
      shape: {},
      run: async (ctx) => listSessions(deps.store.get(), ctx),
      description: tEnglish('comms.listDescription'),
      access: 'read',
      area: 'sessions',
      forApps: true
    })
    this.commands.add({
      name: 'read_session',
      shape: { id: z.string(), limit: z.number().int().min(1).max(100).default(20) },
      run: async (ctx, input) =>
        readSession(deps.store.get(), deps.sessions.transcriptSnapshot(input.id), ctx, input),
      description: tEnglish('comms.readDescription'),
      access: 'read',
      area: 'sessions',
      forApps: true
    })
  }

  issueToken(
    sessionId: string,
    o: { linear?: boolean; jira?: boolean; spaceId?: string } = {}
  ): { url: string; token: string } {
    const url = `http://127.0.0.1:${this.deps.server.port}/mcp/${encodeURIComponent(sessionId)}`
    const token = randomBytes(32).toString('base64url')
    if (this.tokens.has(sessionId)) this.revoke(sessionId)
    this.tokens.set(sessionId, token)
    this.trackers.set(sessionId, { linear: o.linear ?? false, jira: o.jira ?? false })
    if (o.spaceId !== undefined) this.boundSpaces.set(sessionId, o.spaceId)
    return { url, token }
  }

  revoke(sessionId: string): void {
    this.repeats.revoke(sessionId)
    for (const listener of this.revokeListeners) listener(sessionId)
    this.tokens.delete(sessionId)
    this.trackers.delete(sessionId)
    this.boundSpaces.delete(sessionId)
  }

  onRevoke(listener: (sessionId: string) => void): void {
    this.revokeListeners.add(listener)
  }

  registerTool<Shape extends z.ZodRawShape>(
    name: string,
    shape: Shape,
    run: (ctx: MolylabContext, input: z.output<z.ZodObject<Shape>>) => Promise<unknown>,
    description?: string,
    options: {
      // Undeclared access counts as write, the stricter of the two.
      access?: CommandAccess
      area?: CommandArea
      available?: (ctx: MolylabContext) => boolean
      forCheckers?: boolean
      afterReply?: () => void
      repeat?: boolean
    } = {}
  ): void {
    const { repeat, access = 'write', ...rest } = options
    if (this.mcpOnly.has(name)) throw new Error(`${name} is already an MCP-only tool`)
    this.commands.add({
      name,
      shape,
      description,
      access,
      ...rest,
      run: (ctx, input) =>
        repeat
          ? this.repeats.run(ctx.callerSessionId, name, input, () => run(ctx, input))
          : run(ctx, input)
    })
  }

  registerMcpOnlyTool<Shape extends z.ZodRawShape>({
    shape,
    run,
    ...meta
  }: McpOnlyTool<Shape>): void {
    if (this.commands.has(meta.name)) throw new Error(`${meta.name} is already a command`)
    const schema = z.object(shape)
    this.mcpOnly.set(meta.name, {
      ...meta,
      schema,
      run: (ctx, input, signal) => run(ctx, schema.parse(input), signal)
    })
  }

  registerRemoteTools(provider: NonNullable<MolylabMcp['remoteTools']>): void {
    this.remoteTools = provider
  }

  private isChecker(ctx: CallerContext): boolean {
    if (isAppCaller(ctx)) return false
    const caller = this.deps.store.get().sessions.find(({ id }) => id === ctx.callerSessionId)
    return Boolean(caller?.checker)
  }

  createServer(ctx: MolylabContext, afterReply?: (action: () => void) => void): Server {
    const server = new Server(
      { name: MOLYLAB_MCP_NAME, version: '1.0.0' },
      { capabilities: { tools: {} } }
    )
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        ...this.commands.visible(ctx).map(listedTool),
        ...(this.isChecker(ctx)
          ? []
          : [
              ...[...this.mcpOnly.values()].map(listedTool),
              ...((await this.remoteTools?.list(ctx)) ?? [])
            ])
      ]
    }))
    server.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => {
      const only = this.mcpOnly.get(params.name)
      if (only) {
        if (this.isChecker(ctx)) return toolResult({ kind: 'unavailable' })
        return runMcpOnly(only, ctx, params.arguments ?? {}, extra.signal, afterReply)
      }
      const remote = this.remoteTools
      if (this.commands.has(params.name) || !remote?.accepts(params.name)) {
        const outcome = await this.commands.dispatch(ctx, params.name, params.arguments ?? {})
        if (outcome.kind === 'done' && outcome.afterReply) afterReply?.(outcome.afterReply)
        return toolResult(outcome)
      }
      if (this.isChecker(ctx)) return toolResult({ kind: 'unavailable' })
      try {
        // Claude names the agent's tool call in the request; other agents send no id.
        const toolCallId = params._meta?.['claudecode/toolUseId']
        return await remote.call(
          ctx,
          params.name,
          params.arguments ?? {},
          extra.signal,
          typeof toolCallId === 'string' ? toolCallId : undefined
        )
      } catch (error) {
        return toolResult({ kind: 'failed', text: failureText(error) })
      }
    })
    return server
  }

  // No commands by name and no remote tools: apps reach commands through the script tools.
  private createAppServer(ctx: AppContext, afterReply: (action: () => void) => void): Server {
    const server = new Server(
      { name: MOLYLAB_MCP_NAME, version: '1.0.0' },
      { capabilities: { tools: {} }, instructions: tEnglish('outsideApps.instructions') }
    )
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [...this.mcpOnly.values()].map(listedTool)
    }))
    server.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => {
      const tool = this.mcpOnly.get(params.name)
      if (!tool) return toolResult({ kind: 'unavailable' })
      return runMcpOnly(tool, ctx, params.arguments ?? {}, extra.signal, afterReply)
    })
    return server
  }

  // The caller has already checked the app's token and that the request is a POST.
  serveApp(req: IncomingMessage, res: ServerResponse, ctx: AppContext): Promise<void> {
    return this.serve(
      this.createAppServer(ctx, (action) => res.once('finish', action)),
      req,
      res
    )
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const id = authorize(this.tokens, req.url, req.headers.authorization)
    const spaceId =
      id === null ? undefined : (this.boundSpaces.get(id) ?? spaceOf(this.deps.store.get(), id))
    if (id === null || !spaceId) {
      res.writeHead(401).end(tEnglish('comms.unauthorized'))
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end(tEnglish('comms.methodNotAllowed'))
      return
    }
    const ctx = {
      callerSessionId: id,
      spaceId,
      ...(this.trackers.get(id) ?? { linear: false, jira: false })
    }
    await this.serve(
      this.createServer(ctx, (action) => res.once('finish', action)),
      req,
      res
    )
  }

  private async serve(server: Server, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    })
    const closed = (): void => {
      void server
        .close()
        .catch((error: unknown) => console.error('Closing a molylab MCP request failed', error))
    }
    res.once('close', closed)
    await server.connect(transport)
    await transport.handleRequest(req, res)
  }
}

async function runMcpOnly(
  tool: RegisteredMcpOnlyTool,
  ctx: CallerContext,
  input: unknown,
  signal: AbortSignal,
  afterReply: ((action: () => void) => void) | undefined
): Promise<CallToolResult> {
  try {
    const reply = await tool.run(ctx, input, signal)
    for (const action of reply.afterReply) afterReply?.(action)
    return reply.result
  } catch (error) {
    return toolResult({ kind: 'failed', text: failureText(error) })
  }
}

function listedTool({
  name,
  description,
  schema
}: {
  name: string
  description?: string
  schema: z.ZodObject
}): Tool {
  return {
    name,
    description,
    inputSchema: z.toJSONSchema(schema, { io: 'input' }) as Tool['inputSchema']
  }
}

function toolResult(outcome: DispatchOutcome): CallToolResult {
  switch (outcome.kind) {
    case 'done':
      return {
        content: [
          { type: 'text', text: JSON.stringify(outcome.value) },
          ...outcome.images.map(({ data, mimeType }) => ({
            type: 'image' as const,
            data,
            mimeType
          }))
        ]
      }
    case 'unavailable':
      return { isError: true, content: [{ type: 'text', text: tEnglish('comms.toolUnavailable') }] }
    case 'failed':
      return { isError: true, content: [{ type: 'text', text: outcome.text }] }
  }
}
