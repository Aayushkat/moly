import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import {
  RequestError,
  type ContentBlock,
  type CreateElicitationRequest,
  type InitializeResponse,
  type McpServer,
  type PermissionOption,
  type SessionConfigOption,
  type ToolKind,
  type SessionUpdate
} from '@agentclientprotocol/sdk'
import type { AirMethods, UpdateEnvelope } from '../../src/main/agents/air'
import type { AcpSession, AcpMeta, StartOptions } from '../../src/main/agents/acp-session'
import { promptBlocks, joinPromptParts, type PromptPart } from '../../src/main/agents/prompt-images'
import type { PromptImage } from '../../src/shared/types'

import { MODE_FOR_POLICY } from '../../src/main/agents/adapters'

export function promptText(parts: string | PromptPart[]): string {
  return [parts]
    .flat()
    .map((part) => (typeof part === 'string' ? part : part.text))
    .join('\n\n')
}

export const CLAUDE_PLAN_EXIT_OPTIONS: PermissionOption[] = [
  { optionId: 'exit-plan-clear-auto', name: 'Clear and auto', kind: 'allow_always' },
  { optionId: 'exit-plan-auto', name: 'Auto', kind: 'allow_always' },
  { optionId: 'exit-plan-bypass', name: 'Bypass', kind: 'allow_always' },
  { optionId: 'exit-plan-default', name: 'Manual', kind: 'allow_once' },
  { optionId: 'reject', name: 'Reject', kind: 'reject_once' }
]

type Gate = PromiseWithResolvers<void>
const FILE_QUESTION = {
  question_0: {
    type: 'string',
    oneOf: [
      { const: 'No', title: 'No' },
      { const: 'Yes, file it (Recommended)', title: 'Yes, file it (Recommended)' }
    ]
  },
  question_0_custom: { type: 'string' }
} as const

const SECRET_FORM = {
  question_0: { type: 'string', title: 'Token?', _meta: { codex: { isSecret: true } } },
  question_1: { type: 'string', title: 'Which label?' }
} as const

export class ControlledAgent
  extends EventEmitter<{
    update: [UpdateEnvelope]
    exit: [number, Error]
  }>
  implements
    Pick<
      AcpSession,
      | 'initialize'
      | 'newSession'
      | 'loadSession'
      | 'forkSession'
      | 'canFork'
      | 'setMode'
      | 'setConfigOption'
      | 'prompt'
      | 'cancel'
      | 'dispose'
    >
{
  static loadMode: string | null = null
  static unlisted = new Set<string>()
  static refusedModes = new Map<string, string>()
  static sessionEnded = false
  static modeAnswer: Record<string, string> = {}
  static omitModeOption = false
  static optionCalls: [string, string][] = []
  static acceptImages = true
  static canFork = true
  static usage: unknown = undefined
  static tokenUsage: unknown = undefined
  static sentBlocks: ContentBlock[][] = []
  static sent: { text: string; images: PromptImage[] }[] = []
  static steered: ContentBlock[][] = []
  static instances: ControlledAgent[] = []
  static history = new Map<string, SessionUpdate[]>()
  static unrun = new Set<string>()
  static gates = new Map<string, { reached: Gate; release: Gate }>()
  static hold(method: string): { reached: Gate; release: Gate } {
    const gate = { reached: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() }
    this.gates.set(method, gate)
    return gate
  }
  static async spawn(options: StartOptions): Promise<ControlledAgent> {
    const agent = new ControlledAgent(options)
    this.instances.push(agent)
    return agent
  }
  static reset(): void {
    this.loadMode = null
    this.unlisted.clear()
    this.refusedModes.clear()
    this.sessionEnded = false
    this.modeAnswer = {}
    this.omitModeOption = false
    this.optionCalls = []
    this.acceptImages = true
    this.canFork = true
    this.sent = []
    this.sentBlocks = []
    this.usage = undefined
    this.tokenUsage = undefined
    this.steered = []
    this.instances = []
    this.history.clear()
    this.unrun.clear()
    this.gates.clear()
  }
  get initializeResponse(): Pick<InitializeResponse, 'agentCapabilities' | '_meta'> {
    return {
      agentCapabilities: { promptCapabilities: { image: ControlledAgent.acceptImages } },
      _meta: { steering: { supported: true } }
    }
  }
  get canFork(): boolean {
    return ControlledAgent.canFork
  }
  readonly pid = 70000 + ControlledAgent.instances.length
  private id = ''
  private get effortId(): string {
    return this.options.kind === 'grok' ? 'reasoning_effort' : 'effort'
  }
  meta?: AcpMeta
  private systemPrompt?: string
  private mcpServers: McpServer[] = []
  private values: Record<string, string> = { model: 'big' }
  private prompts = 0
  private runningLongCommand = false
  private stopped = Promise.withResolvers<never>()
  private turn: {
    result: PromiseWithResolvers<{ stopReason: string }>
    finish: () => void
  } | null = null
  constructor(private options: StartOptions) {
    super()
    this.values.mode = options.kind === 'claude' ? 'auto' : 'agent'
    this.values[this.effortId] = 'low'
    void this.stopped.promise.catch(() => {})
  }
  ask(
    request: CreateElicitationRequest
  ): ReturnType<NonNullable<StartOptions['onQuestion']>> | undefined {
    return this.options.onQuestion?.(request, new AbortController().signal)
  }
  private async step(method: string): Promise<void> {
    const gate = ControlledAgent.gates.get(method)
    if (gate) {
      ControlledAgent.gates.delete(method)
      gate.reached.resolve()
      await Promise.race([gate.release.promise, this.stopped.promise])
    }
  }
  async initialize(): Promise<void> {
    await this.step('initialize')
  }
  async newSession(
    meta?: AcpMeta,
    mcpServers: McpServer[] = [],
    systemPrompt?: string
  ): Promise<{ sessionId: string; configOptions: SessionConfigOption[] }> {
    await this.step('session/new')
    const home = this.options.baseEnv?.GROK_HOME
    if (home && existsSync(join(home, 'fake-signed-out')))
      throw new RequestError(-32000, 'Authentication required')
    this.meta = meta
    this.systemPrompt = systemPrompt
    this.mcpServers = mcpServers
    this.id = randomUUID()
    ControlledAgent.history.set(this.id, [])
    if (this.options.kind === 'codex') ControlledAgent.unrun.add(this.id)
    return { sessionId: this.id, configOptions: this.configOptions() }
  }
  async loadSession(
    id: string,
    meta?: AcpMeta,
    mcpServers: McpServer[] = [],
    systemPrompt?: string
  ): Promise<{ configOptions: SessionConfigOption[] }> {
    await this.step('session/load')
    const home = this.options.baseEnv?.GROK_HOME
    if (home && existsSync(join(home, 'fake-signed-out')))
      throw new RequestError(-32000, 'Authentication required')
    if (this.options.kind === 'codex' && ControlledAgent.unrun.has(id))
      throw RequestError.internalError()
    this.id = id
    if (ControlledAgent.loadMode) this.values.mode = ControlledAgent.loadMode
    this.meta = meta
    this.systemPrompt = systemPrompt
    this.mcpServers = mcpServers
    for (const update of ControlledAgent.history.get(id) ?? [])
      this.emit('update', { sessionId: this.id, update: structuredClone(update) })
    return { configOptions: this.configOptions() }
  }
  async forkSession(
    sourceId: string,
    meta: AcpMeta,
    mcpServers: McpServer[],
    systemPrompt: string
  ): Promise<{ sessionId: string; configOptions: SessionConfigOption[] }> {
    await this.step('session/fork')
    const messageId = meta.jetbrains?.air.fork.messageId
    const history = ControlledAgent.history.get(sourceId) ?? []
    const at = history.findLastIndex(
      (update) => 'messageId' in update && update.messageId === messageId
    )
    if (at < 0) throw RequestError.invalidParams({ messageId }, 'Fork point message not found')
    this.meta = meta
    this.systemPrompt = systemPrompt
    this.mcpServers = mcpServers
    this.id = randomUUID()
    ControlledAgent.history.set(this.id, structuredClone(history.slice(0, at + 1)))
    return { sessionId: this.id, configOptions: this.configOptions() }
  }
  async ext<M extends keyof AirMethods>(method: M, params: AirMethods[M]): Promise<unknown> {
    if ('prompt' in params) ControlledAgent.steered.push(params.prompt)
    await this.step(method)
    if (method === '_session/steering') {
      return { outcome: this.turn ? 'injected' : 'promptRequired' }
    }
    if (method === '_session/async_task/stop') return { stopped: true }
    return {}
  }
  async setMode(): Promise<void> {
    await this.step('session/set_mode')
  }
  async setConfigOption(id: string, value: string): Promise<SessionConfigOption[]> {
    ControlledAgent.optionCalls.push([id, value])
    await this.step('session/set_config_option')
    await this.step(`session/set_config_option/${id}`)
    if (ControlledAgent.sessionEnded) throw RequestError.internalError(undefined, 'session ended')
    if (id === 'mode') {
      if (ControlledAgent.unlisted.has(value)) throw RequestError.invalidParams()
      const reason = ControlledAgent.refusedModes.get(value)
      if (reason) throw RequestError.internalError({ details: reason })
      this.values.mode = ControlledAgent.modeAnswer[value] ?? value
      return this.configOptions().filter(
        (option) => !ControlledAgent.omitModeOption || option.id !== 'mode'
      )
    }
    const option = this.configOptions().find((option) => option.id === id)
    if (!option || !['big', 'small', 'low', 'high'].includes(value))
      throw new RequestError(-32602, 'Unknown option')
    this.values[id] = value
    return this.configOptions()
  }
  private configOptions(): SessionConfigOption[] {
    const modes = MODE_FOR_POLICY[this.options.kind]
    return [
      ...(modes === null
        ? []
        : [
            {
              type: 'select' as const,
              id: 'mode',
              name: 'Mode',
              category: 'mode',
              currentValue: this.values.mode,
              options: [
                ...Object.values(modes),
                ...(this.options.kind === 'claude' ? ['plan'] : [])
              ]
                .filter((value) => !ControlledAgent.unlisted.has(value))
                .map((value) => ({ value, name: value }))
            }
          ]),
      {
        type: 'select',
        id: 'model',
        name: 'Model',
        category: 'model',
        currentValue: this.values.model,
        options: [
          { value: 'big', name: 'Big' },
          { value: 'small', name: 'Small' }
        ]
      },
      {
        type: 'select',
        id: this.effortId,
        name: 'Effort',
        category: 'thought_level',
        currentValue: this.values[this.effortId],
        options: [
          { value: 'low', name: 'Low' },
          { value: 'high', name: 'High' }
        ]
      }
    ]
  }
  private record(update: SessionUpdate): void {
    ControlledAgent.history.get(this.id)?.push(structuredClone(update))
    ControlledAgent.unrun.delete(this.id)
  }
  private update(update: SessionUpdate): void {
    this.record(update)
    this.emit('update', { sessionId: this.id, update })
  }
  reportMode(value: string): void {
    this.reportOptions({ mode: value })
  }
  reportOptions(patch: Record<string, string>): void {
    Object.assign(this.values, patch)
    this.update({ sessionUpdate: 'config_option_update', configOptions: this.configOptions() })
  }
  agentLine(text: string): void {
    this.say(text)
  }
  say(text: string): void {
    this.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
  }
  prompt(
    parts: string | PromptPart[],
    images: PromptImage[] = []
  ): Promise<{ stopReason: string; usage?: unknown; tokenUsage?: unknown }> {
    const result = Promise.withResolvers<{
      stopReason: string
      usage?: unknown
      tokenUsage?: unknown
    }>()
    const turn = { result, finish: () => {} }
    this.turn = turn
    let text = promptText(parts)
    ControlledAgent.sentBlocks.push(promptBlocks(joinPromptParts([parts].flat()), images))
    ControlledAgent.sent.push({ text, images })
    const messageId = randomUUID()
    for (const image of images)
      this.record({
        sessionUpdate: 'user_message_chunk',
        messageId,
        content:
          this.options.kind === 'codex'
            ? { type: 'text', text: `[@image](data:${image.mimeType};base64,${image.data})` }
            : { type: 'image', ...image }
      })
    if (text || images.length === 0)
      this.record({
        sessionUpdate: 'user_message_chunk',
        messageId,
        content: { type: 'text', text }
      })
    text = text.replace(/^<moly-task-rules>[\s\S]*?<\/moly-task-rules>\n\n/, '')
    this.runningLongCommand = text === 'LONGCMD'
    this.prompts++
    turn.finish = () => {
      if (this.turn !== turn) return
      this.update({ sessionUpdate: 'usage_update', used: 1000 * this.prompts, size: 200000 })
      this.turn = null
      result.resolve({
        stopReason: 'end_turn',
        usage: ControlledAgent.usage,
        tokenUsage: ControlledAgent.tokenUsage
      })
    }
    const run = async (): Promise<void> => {
      await this.step('prompt')
      if (this.turn !== turn) return
      const config =
        this.options.baseEnv?.[
          { claude: 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME', grok: 'GROK_HOME' }[this.options.kind]
        ]
      const limit = config && join(config, 'fake-limit')
      if (limit && existsSync(limit)) {
        if (this.options.kind === 'grok') {
          this.turn = null
          result.reject(new RequestError(-32603, 'Rate limit exceeded'))
          return
        }
        const resetsAt = Number(readFileSync(limit, 'utf8'))
        // A model limit file leaves the account windows with room: 20% and 40% used.
        const modelLimit = join(config, 'fake-limit-type')
        const type = existsSync(modelLimit) ? readFileSync(modelLimit, 'utf8') : null
        this.say('working…')
        this.update({
          sessionUpdate: 'usage_update',
          used: 1,
          size: 100,
          _meta: {
            '_claude/rateLimit': {
              status: 'rejected',
              rateLimitType: type ?? 'five_hour',
              resetsAt,
              unifiedWindows: {
                five_hour: type
                  ? { utilization: 0.2, resetsAt, status: 'allowed' }
                  : { utilization: 1, resetsAt, status: 'rejected' },
                seven_day: {
                  utilization: type ? 0.4 : 0.63,
                  resetsAt: resetsAt + 604800,
                  status: 'allowed'
                }
              }
            }
          }
        })
        this.turn = null
        result.reject(
          new RequestError(
            -32603,
            'rate limited',
            this.options.kind === 'codex'
              ? { codexErrorInfo: 'usageLimitExceeded' }
              : { errorKind: 'rate_limit' }
          )
        )
        return
      }
      if (config && existsSync(join(config, 'fake-signed-out'))) {
        this.turn = null
        if (this.options.kind === 'claude') {
          this.say(
            'Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again.'
          )
          result.reject(RequestError.authRequired())
        } else
          result.reject(
            new RequestError(-32603, 'Failed to authenticate', {
              errorKind: 'authentication_failed'
            })
          )
        return
      }
      if (text === 'CRASH' || text === 'ERROR' || text === 'REPLY_ERROR') {
        const error = new Error(
          text === 'CRASH' ? 'Agent process exited (code 3)' : 'Scripted agent error'
        )
        if (text === 'REPLY_ERROR') this.say('partial')
        this.turn = null
        result.reject(error)
        if (text === 'CRASH') this.emit('exit', 3, error)
        return
      }
      if (text === 'PERMISSION' || text === 'AIR_PERMISSION' || text === 'PERMISSION_HOLD') {
        const { outcome } = await this.askPermission(
          text === 'AIR_PERMISSION' ? 'child:opaque' : this.id
        )
        if (this.turn !== turn) return
        this.say(outcome.outcome === 'selected' ? outcome.optionId : 'cancelled')
        // The turn goes on after the answer until release().
        if (text === 'PERMISSION_HOLD') return
      } else if (text === 'COMMAND') {
        const { outcome } = await this.askPermission(this.id, randomUUID(), [])
        if (this.turn !== turn) return
        this.say(outcome.outcome === 'selected' ? outcome.optionId : 'cancelled')
      } else if (text === 'WRITE' || text.startsWith('WRITE ')) {
        const path = text.slice(6)
        const { outcome } = await this.options.onPermission({
          sessionId: this.id,
          toolCall: {
            toolCallId: randomUUID(),
            title: 'Edit file',
            kind: 'edit',
            ...(path ? { locations: [{ path }] } : {})
          },
          options: [
            { optionId: 'allow-edits-session', name: 'Always allow', kind: 'allow_always' },
            { optionId: 'allow-once', name: 'Allow', kind: 'allow_once' },
            { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' }
          ]
        })
        if (this.turn !== turn) return
        this.say(outcome.outcome === 'selected' ? outcome.optionId : 'cancelled')
      } else if (text.startsWith('RUN ') || text.startsWith('READ ')) {
        const target = text.slice(text.indexOf(' ') + 1)
        const { outcome } = text.startsWith('RUN ')
          ? await this.askPermission(this.id, randomUUID(), [{ path: this.options.cwd }], {
              title: target,
              kind: 'execute'
            })
          : await this.askPermission(this.id, randomUUID(), [{ path: target }], {
              title: 'Read file',
              kind: 'read'
            })
        if (this.turn !== turn) return
        this.say(outcome.outcome === 'selected' ? outcome.optionId : 'cancelled')
      } else if (text === 'IMAGE') {
        this.update({
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'image', mimeType: 'image/png', data: '' }
        })
        const toolCallId = randomUUID()
        this.update({
          sessionUpdate: 'tool_call',
          toolCallId,
          title: 'Read file',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'tool output' } }]
        })
      } else if (existsSync(join(this.options.cwd, 'fake-short-reply'))) this.say('ok')
      else if (text === 'META') this.say(JSON.stringify(this.meta ?? null))
      else if (text.startsWith('MESSAGE '))
        this.update({
          sessionUpdate: 'agent_message_chunk',
          messageId: randomUUID(),
          content: { type: 'text', text: text.slice(8) }
        })
      else if (text === 'QUESTION' || text === 'QUESTIONS') {
        this.update({
          sessionUpdate: 'tool_call',
          toolCallId: 'question-tool',
          title: 'AskUserQuestion',
          kind: 'other',
          status: 'in_progress',
          _meta: { claudeCode: { toolName: 'AskUserQuestion' } }
        })
        const answer = await this.options.onQuestion?.(
          {
            mode: 'form',
            sessionId: this.id,
            toolCallId: 'question-tool',
            message: 'File the issue?',
            requestedSchema: {
              type: 'object',
              properties: text === 'QUESTIONS' ? SECRET_FORM : FILE_QUESTION
            }
          },
          new AbortController().signal
        )
        this.update({
          sessionUpdate: 'tool_call_update',
          toolCallId: 'question-tool',
          status: 'completed'
        })
        this.say(JSON.stringify(answer))
      } else if (text === 'TEXT_QUESTION')
        this.say('File the issue? I recommend yes, but without item 6.')
      else if (text === 'SYSTEM') this.say(JSON.stringify(this.systemPrompt ?? null))
      else if (text.startsWith('ENV ')) {
        const name = text.slice(4)
        this.say(`env:${name}=${this.options.baseEnv?.[name] ?? 'unset'}`)
      } else if (text === 'MCP')
        this.say(`mcp:${this.mcpServers.map(({ name }) => name).join(',')}`)
      else if (text === 'OPTIONS')
        this.say(`model=${this.values.model} effort=${this.values[this.effortId]}`)
      else if (text.startsWith('MODEL ')) {
        this.values.model = text.slice(6)
        this.update({ sessionUpdate: 'config_option_update', configOptions: this.configOptions() })
        this.say(`model=${this.values.model}`)
      } else if (text === 'IDLE_COMPACT' || text === 'IDLE_COMPACT failed') {
        this.say(`echo: ${text}`)
        turn.finish()
        await this.step('idle-compaction')
        await this.idleCompaction(text.endsWith('failed') ? 'failed' : 'completed')
        return
      } else if (text === '/compact') {
        this.prompts = 0
        this.say('compacted')
      } else {
        this.say('echo: ')
        this.say(text)
      }
      turn.finish()
    }
    if (text === 'HOLD' || text === 'LONGCMD') {
      this.say('echo: ')
      const finish = turn.finish
      turn.finish = () => {
        this.say(text)
        finish()
      }
    } else void run().catch(() => {})
    return result.promise
  }
  // The adapter's own /compact on an idle chat: no prompt and no prompt result, only the tool call.
  private async idleCompaction(status: 'completed' | 'failed'): Promise<void> {
    const toolCallId = randomUUID()
    this.update({
      sessionUpdate: 'tool_call',
      toolCallId,
      title: 'Compact conversation',
      kind: 'think',
      status: 'in_progress',
      _meta: { jetbrains: { air: { contextCompaction: { version: 1 } } } }
    })
    await this.step('idle-compaction-end')
    const facts = { version: 1, trigger: 'idle', preTokens: 210_000 }
    this.update({
      sessionUpdate: 'tool_call_update',
      toolCallId,
      status,
      _meta: {
        jetbrains: {
          air: { contextCompaction: status === 'failed' ? facts : { ...facts, postTokens: 30_000 } }
        }
      }
    })
    if (status === 'completed')
      this.update({ sessionUpdate: 'usage_update', used: 30_000, size: 200000 })
  }
  // Helpers and background tasks ask with no prompt open, under their own session id.
  askPermission(
    sessionId: string,
    toolCallId: string = randomUUID(),
    locations: { path: string }[] = this.options.kind === 'grok'
      ? [{ path: this.options.cwd }]
      : [],
    call: { title: string; kind: ToolKind; rawInput?: unknown; _meta?: Record<string, unknown> } = {
      title: 'Run a command',
      kind: 'execute'
    }
  ): ReturnType<StartOptions['onPermission']> {
    return this.options.onPermission({
      sessionId,
      toolCall: {
        toolCallId,
        ...call,
        ...(locations.length > 0 ? { locations } : {})
      },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' }
      ]
    })
  }
  planExit(): ReturnType<StartOptions['onPermission']> {
    return this.options.onPermission({
      sessionId: this.id,
      toolCall: { toolCallId: randomUUID(), title: 'Exit plan mode' },
      options: CLAUDE_PLAN_EXIT_OPTIONS
    })
  }
  release(): void {
    this.turn?.finish()
  }
  async cancel(): Promise<void> {
    if (this.runningLongCommand) {
      this.runningLongCommand = false
      return
    }
    this.turn?.result.resolve({ stopReason: 'cancelled' })
    this.turn = null
  }
  async dispose(): Promise<void> {
    await this.step('dispose')
    this.turn?.result.reject(new Error('Disposed'))
    this.turn = null
    this.stopped.reject(new Error('Disposed'))
    this.removeAllListeners()
  }
}
