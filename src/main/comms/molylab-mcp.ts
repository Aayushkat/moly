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

export const MAX_TOOL_WAIT_SEC = { claude: 600, codex: 50, grok: 50 } satisfies Record<
  AgentKind,
  number
>

export interface MolylabContext {
  callerSessionId: string
  spaceId: string
  linear: boolean
}

function spaceOf(state: AppState, sessionId: string): string | undefined {
  const session = state.sessions.find(({ id }) => id === sessionId)
  const task = state.tasks.find(({ id }) => id === session?.taskId)
  return state.projects.find(({ id }) => id === task?.projectId)?.spaceId
}

export function scopedSession(state: AppState, ctx: MolylabContext, id: string): Session {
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
  ctx: MolylabContext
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
      isYou: session.id === ctx.callerSessionId
    }))
}

export function readSession(
  state: AppState,
  items: ChatItem[],
  ctx: MolylabContext,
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
  private revoked?: (sessionId: string) => void
  private readonly tokens = new Map<string, string>()
  private readonly linearSessions = new Set<string>()
  readonly commands = new CommandRegistry((ctx) => this.isChecker(ctx))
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
    this.registerTool(
      'list_sessions',
      {},
      async (ctx) => listSessions(deps.store.get(), ctx),
      tEnglish('comms.listDescription'),
      { access: 'read', area: 'sessions' }
    )
    this.registerTool(
      'read_session',
      { id: z.string(), limit: z.number().int().min(1).max(100).default(20) },
      async (ctx, input) =>
        readSession(deps.store.get(), deps.sessions.transcriptSnapshot(input.id), ctx, input),
      tEnglish('comms.readDescription'),
      { access: 'read', area: 'sessions' }
    )
  }

  issueToken(sessionId: string, o: { linear?: boolean } = {}): { url: string; token: string } {
    const url = `http://127.0.0.1:${this.deps.server.port}/mcp/${encodeURIComponent(sessionId)}`
    const token = randomBytes(32).toString('base64url')
    if (this.tokens.has(sessionId)) this.revoke(sessionId)
    this.tokens.set(sessionId, token)
    if (o.linear) this.linearSessions.add(sessionId)
    else this.linearSessions.delete(sessionId)
    return { url, token }
  }

  revoke(sessionId: string): void {
    this.repeats.revoke(sessionId)
    this.revoked?.(sessionId)
    this.tokens.delete(sessionId)
    this.linearSessions.delete(sessionId)
  }

  onRevoke(listener: (sessionId: string) => void): void {
    this.revoked = listener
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

  registerRemoteTools(provider: NonNullable<MolylabMcp['remoteTools']>): void {
    this.remoteTools = provider
  }

  private isChecker(ctx: MolylabContext): boolean {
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
        ...this.commands.visible(ctx).map(({ name, description, schema }) => ({
          name,
          description,
          inputSchema: z.toJSONSchema(schema, { io: 'input' }) as Tool['inputSchema']
        })),
        ...(this.isChecker(ctx) ? [] : ((await this.remoteTools?.list(ctx)) ?? []))
      ]
    }))
    server.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => {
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

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const id = authorize(this.tokens, req.url, req.headers.authorization)
    const spaceId = id === null ? undefined : spaceOf(this.deps.store.get(), id)
    if (id === null || !spaceId) {
      res.writeHead(401).end(tEnglish('comms.unauthorized'))
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end(tEnglish('comms.methodNotAllowed'))
      return
    }
    const ctx = { callerSessionId: id, spaceId, linear: this.linearSessions.has(id) }
    const server = this.createServer(ctx, (action) => res.once('finish', action))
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
