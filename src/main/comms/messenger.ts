import { RefusedResult } from './command-registry'
import { CommandRefusal } from '../../shared/localized-error'
import { latestSuccessor } from '../../shared/sessions'
import type {
  AgentKind,
  AppState,
  CreateSessionOptions,
  Project,
  Session,
  Space,
  TurnEnd
} from '../../shared/types'
import { resolveIdentity } from '../../shared/overrides'
import { t, tEnglish } from '../../renderer/src/strings/t'
import type { StateStore } from '../store'
import type { SessionManager } from '../agents/session-manager'
import { AGENT_KINDS } from '../../shared/types'
import { messageOf } from '../../shared/errors'
import { classifyTurnError } from '../limits/live-event'
import { sessionLabel } from '../session-label'
import type { LimitService } from '../limits/limit-service'
import { FreezeRefusal, sessionAccountId } from '../identity'
import { HAS_DEFAULT_LOGIN } from '../../shared/types'
import {
  MessageGuard,
  MAX_MESSAGES_PER_MINUTE,
  MAX_WAKES_WITHOUT_HUMAN,
  MAX_FINISH_WAKES_WITHOUT_HUMAN,
  DUPLICATE_WINDOW_MS
} from './guard'
import {
  MAX_TOOL_WAIT_SEC,
  scopedSession,
  type MolylabContext,
  type MolylabMcp
} from './molylab-mcp'
import { z } from 'zod'
import { FinishWakes } from './finish-wakes'
import { excerptReport } from './report-excerpt'

const hasText = (text: string): boolean => /[^\s\u200b-\u200d\u2060\ufeff]/u.test(text)

const FINISHED_MESSAGE_MAX_CHARS = 12_000

// The calling agent hears that the agent is unavailable, never why.
function agentUnavailable(agent: AgentKind, options?: ErrorOptions): Error {
  return new Error(
    tEnglish('comms.agentUnavailable', { agent: tEnglish(`vendor.${agent}`) }),
    options
  )
}

function assertAgentAvailable(space: Space, project: Project, agent: AgentKind): void {
  if (HAS_DEFAULT_LOGIN[agent]) return
  if (sessionAccountId(resolveIdentity(space, project), agent, undefined) !== null) return
  throw agentUnavailable(agent)
}

type WaitResult = {
  status: 'finished' | 'idle' | 'paused' | 'queued' | 'error' | 'timeout'
  finalMessage: string | null
}

export function envelope(
  from: { id: string; label: string; taskTitle: string },
  text: string
): string {
  return tEnglish('comms.envelope', { ...from, text })
}

export function turnEndReport(
  label: string,
  sessionId: string,
  agent: AgentKind,
  event: Pick<TurnEnd, 'error' | 'finalMessage' | 'started'>
): string {
  if (event.error === null)
    return tEnglish('comms.finished', {
      label,
      message: excerptReport(event.finalMessage, sessionId, FINISHED_MESSAGE_MAX_CHARS)
    })
  if (!event.started) return tEnglish('comms.couldNotStart', { label })
  const kind = classifyTurnError(agent, event.error)
  if (kind === 'other' || kind === 'connection')
    return tEnglish('comms.stopped', { label, error: messageOf(event.error) })
  return tEnglish('comms.stoppedWithoutReason', { label })
}

export class Messenger {
  private readonly guard = new MessageGuard()
  private readonly now: () => number
  private readonly unsubscribe: (() => void)[]
  private readonly finishWakes: FinishWakes
  private readonly activeWaits = new Set<{ caller: string; target: string }>()
  private readonly waits = new Set<() => void>()

  constructor(
    private readonly d: {
      store: StateStore
      sessions: SessionManager
      now?: () => number
      limits: Pick<LimitService, 'snapshot' | 'exhaustedUntil'>
    }
  ) {
    this.now = d.now ?? Date.now
    this.finishWakes = new FinishWakes({
      store: d.store,
      sessions: d.sessions,
      guard: this.guard
    })
    this.unsubscribe = [
      d.sessions.onRemoved((ids) => {
        this.guard.removed(ids)
        this.finishWakes.removed(ids)
      }),
      d.sessions.beforeTurn((id, origins) => {
        if (origins.includes('user')) this.guard.humanPrompted(id)
        return []
      }),
      d.sessions.onTurnEnd(async (event) => {
        if (event.retrying || event.origins.includes('compact')) return
        const state = d.store.get()
        const child = state.sessions.find(({ id }) => id === event.sessionId)
        const creator = latestSuccessor(state.sessions, child?.spawnedBySessionId)
        // A checker's remarks reach its builder once, from CheckSessions, not turn by turn.
        if (!child || child.checker || !creator || creator.removing) return
        const text = this.wrap(
          state,
          child,
          turnEndReport(sessionLabel(state, child.id), child.id, child.agent, event)
        )
        const { entryId } = await d.sessions.enqueueEntry(creator.id, {
          origin: 'message',
          text,
          fromSessionId: child.id,
          startsTurn: false
        })
        d.sessions.notice(creator.id, text)
        const waited = [...this.activeWaits].some(
          (wait) => wait.caller === creator.id && wait.target === child.id
        )
        const kind = classifyTurnError(child.agent, event.error)
        if (!waited && kind !== 'exhausted' && kind !== 'auth')
          this.finishWakes.add(creator.id, entryId)
      })
    ]
  }

  dispose(): void {
    this.finishWakes.dispose()
    for (const off of this.unsubscribe) off()
    for (const cancel of this.waits) cancel()
  }

  private wrap(state: AppState, from: Session, text: string): string {
    const task = state.tasks.find(({ id }) => id === from.taskId)
    if (!task) throw new Error(tEnglish('comms.taskNotFound'))
    return envelope(
      { id: from.id, label: sessionLabel(state, from.id), taskTitle: task.title },
      text
    )
  }

  async send(
    ctx: MolylabContext,
    i: { to: string; text: string; wake: boolean }
  ): Promise<{
    delivered: boolean
    reason?: 'throttled' | 'duplicate' | 'wake-limit'
    startedTurn: boolean
  }> {
    if (!hasText(i.text)) throw new Error(tEnglish('comms.emptyMessage'))
    const state = this.d.store.get()
    const from = scopedSession(state, ctx, ctx.callerSessionId)
    scopedSession(state, ctx, i.to)
    const text = this.wrap(state, from, i.text)
    const verdict = this.guard.check(from.id, i.to, i.text, this.now())
    if (verdict !== 'ok') return { delivered: false, reason: verdict, startedTurn: false }
    const releaseWake = i.wake ? this.guard.reserveWake(i.to) : null
    const limited = i.wake && releaseWake === null
    let queued: boolean
    try {
      ;({ queued } = await this.d.sessions.enqueue(i.to, {
        origin: 'message',
        text,
        fromSessionId: from.id,
        startsTurn: i.wake && !limited
      }))
    } catch (error) {
      releaseWake?.()
      this.guard.forget(from.id, i.to, i.text)
      throw error
    }
    this.d.sessions.notice(i.to, text)
    if (limited)
      this.d.sessions.notice(i.to, t('comms.wakeLimit', { limit: MAX_WAKES_WITHOUT_HUMAN }))
    return {
      delivered: true,
      ...(limited ? { reason: 'wake-limit' as const } : {}),
      startedTurn: i.wake && !limited && !queued
    }
  }

  private checkSpawn(ctx: MolylabContext, target: string, text: string): void {
    const verdict = this.guard.check(ctx.callerSessionId, target, text, this.now(), true)
    if (verdict === 'throttled')
      throw new CommandRefusal(tEnglish('comms.throttled', { limit: MAX_MESSAGES_PER_MINUTE }))
  }

  async createTask(
    ctx: MolylabContext,
    i: { title: string; agent: AgentKind; prompt: string }
  ): Promise<{ taskId: string; sessionId: string; queued: boolean }> {
    if (!hasText(i.title)) throw new Error(tEnglish('comms.emptyTitle'))
    if (!hasText(i.prompt)) throw new Error(tEnglish('comms.emptyPrompt'))
    if (i.prompt.trimStart().startsWith('/')) throw new Error(tEnglish('comms.slashPrompt'))
    const state = this.d.store.get()
    const caller = scopedSession(state, ctx, ctx.callerSessionId)
    const task = state.tasks.find(({ id }) => id === caller.taskId)
    const project = state.projects.find(({ id }) => id === task?.projectId)
    const space = state.spaces.find(({ id }) => id === project?.spaceId)
    if (!task || !project || !space) throw new Error(tEnglish('comms.taskNotFound'))
    assertAgentAvailable(space, project, i.agent)
    const target = `task:${task.projectId}`
    const text = JSON.stringify([i.title, i.agent, i.prompt])
    this.checkSpawn(ctx, target, text)
    let created: Awaited<ReturnType<SessionManager['createTask']>>
    try {
      created = await this.d.sessions.createTask(
        { projectId: task.projectId, title: i.title.trim(), agent: i.agent },
        { spawnedBySessionId: caller.id, skillFlowId: state.settings.newSessionSkillFlowId }
      )
    } catch (error) {
      this.guard.forget(caller.id, target, text)
      if (error instanceof FreezeRefusal) throw agentUnavailable(i.agent, { cause: error })
      throw error
    }
    const { queued } = await this.d.sessions.enqueue(created.session.id, {
      origin: 'spawn',
      text: i.prompt,
      fromSessionId: caller.id,
      startsTurn: true
    })
    return { taskId: created.task.id, sessionId: created.session.id, queued }
  }

  async createSession(
    ctx: MolylabContext,
    i: {
      agent: AgentKind
      prompt: string
      taskId?: string
      model?: string
      effort?: string
    }
  ): Promise<{ sessionId: string; queued: boolean }> {
    if (!hasText(i.prompt)) throw new Error(tEnglish('comms.emptyPrompt'))
    if (i.prompt.trimStart().startsWith('/')) throw new Error(tEnglish('comms.slashPrompt'))
    const state = this.d.store.get()
    const caller = scopedSession(state, ctx, ctx.callerSessionId)
    const task = state.tasks.find(({ id }) => id === (i.taskId ?? caller.taskId))
    const project = state.projects.find(({ id }) => id === task?.projectId)
    const space = state.spaces.find(({ id }) => id === ctx.spaceId)
    if (!task || !project || !space || project.spaceId !== space.id)
      throw new Error(tEnglish('comms.taskNotFound'))
    if (task.orchestratorHome) throw new Error(tEnglish('comms.orchestratorWorktree'))
    const options: CreateSessionOptions = { model: i.model, effort: i.effort }
    assertAgentAvailable(space, project, i.agent)
    const target = `session:${task.id}`
    const text = JSON.stringify([i.agent, options, i.prompt])
    this.checkSpawn(ctx, target, text)
    let session: Session
    try {
      ;({ session } = await this.d.sessions.createSession(task.id, i.agent, {
        ...options,
        spawnedBySessionId: caller.id,
        skillFlowId: state.settings.newSessionSkillFlowId
      }))
    } catch (error) {
      this.guard.forget(caller.id, target, text)
      if (error instanceof FreezeRefusal) throw agentUnavailable(i.agent, { cause: error })
      throw error
    }
    if (session.status === 'error') {
      this.guard.forget(caller.id, target, text)
      throw new Error(tEnglish('comms.helperStartFailed'))
    }
    const { queued } = await this.d.sessions.enqueue(session.id, {
      origin: 'spawn',
      text: i.prompt,
      fromSessionId: caller.id,
      startsTurn: true
    })
    return { sessionId: session.id, queued }
  }

  async waitFor(ctx: MolylabContext, i: { id: string; timeoutSec: number }): Promise<WaitResult> {
    const state = this.d.store.get()
    const caller = scopedSession(state, ctx, ctx.callerSessionId)
    const target = scopedSession(state, ctx, i.id)
    if (caller.id === target.id) throw new Error(tEnglish('comms.waitSelf'))
    if (target.pausedUntil) return { status: 'paused', finalMessage: null }
    if (target.status === 'queued' || target.status === 'error')
      return { status: target.status, finalMessage: null }
    const pending = state.pendingPrompts.some(
      (p) => p.sessionId === target.id && p.startsTurn && p.status === 'queued'
    )
    if (target.status !== 'running' && !pending) return { status: 'idle', finalMessage: null }
    const seconds = Math.max(1, Math.min(MAX_TOOL_WAIT_SEC[caller.agent], i.timeoutSec))
    const waiting = { caller: caller.id, target: target.id }
    this.activeWaits.add(waiting)
    return new Promise((resolve, reject) => {
      const settle = (done: () => void): void => {
        clearTimeout(timer)
        off()
        removed()
        this.waits.delete(cancel)
        this.activeWaits.delete(waiting)
        done()
      }
      const finish = (result: WaitResult): void => settle(() => resolve(result))
      const off = this.d.sessions.onTurnEnd((event) => {
        if (event.sessionId === target.id && !event.retrying)
          finish({ status: event.error ? 'error' : 'finished', finalMessage: event.finalMessage })
      })
      const removed = this.d.sessions.onRemoved((ids) => {
        if (ids.has(target.id) || ids.has(caller.id)) {
          settle(() => reject(new Error(tEnglish('comms.sessionNotFound'))))
        }
      })
      const cancel = (): void => finish({ status: 'timeout', finalMessage: null })
      const timer = setTimeout(cancel, seconds * 1000)
      this.waits.add(cancel)
    })
  }
}

export function registerMessagingTools(
  mcp: Pick<MolylabMcp, 'registerTool'>,
  messenger: Messenger
): void {
  const agent = z.enum(AGENT_KINDS)
  mcp.registerTool(
    'send_message',
    { to: z.string(), text: z.string(), wake: z.boolean() },
    async (ctx, i) => {
      const result = await messenger.send(ctx, i)
      return result.delivered ? result : new RefusedResult(result)
    },
    tEnglish('comms.sendDescription', {
      wakes: MAX_WAKES_WITHOUT_HUMAN,
      perMinute: MAX_MESSAGES_PER_MINUTE,
      minutes: DUPLICATE_WINDOW_MS / 60_000
    }),
    { access: 'write', area: 'sessions' }
  )
  mcp.registerTool(
    'create_task',
    { title: z.string(), agent, prompt: z.string() },
    (ctx, i) => messenger.createTask(ctx, i),
    tEnglish('comms.createTaskDescription', {
      minutes: DUPLICATE_WINDOW_MS / 60_000,
      finishWakes: MAX_FINISH_WAKES_WITHOUT_HUMAN,
      reportMax: FINISHED_MESSAGE_MAX_CHARS.toLocaleString('en-US')
    }),
    { access: 'write', area: 'sessions', repeat: true }
  )
  mcp.registerTool(
    'create_session',
    {
      agent,
      prompt: z.string(),
      taskId: z.string().optional(),
      model: z.string().optional(),
      effort: z.string().optional()
    },
    (ctx, i) => messenger.createSession(ctx, i),
    tEnglish('comms.createSessionDescription', {
      minutes: DUPLICATE_WINDOW_MS / 60_000,
      finishWakes: MAX_FINISH_WAKES_WITHOUT_HUMAN,
      reportMax: FINISHED_MESSAGE_MAX_CHARS.toLocaleString('en-US')
    }),
    { access: 'write', area: 'sessions', repeat: true }
  )
  mcp.registerTool(
    'wait_for_session',
    { id: z.string(), timeoutSec: z.number() },
    (ctx, i) => messenger.waitFor(ctx, i),
    tEnglish('comms.waitDescription', {
      claudeMax: MAX_TOOL_WAIT_SEC.claude,
      codexMax: MAX_TOOL_WAIT_SEC.codex,
      grokMax: MAX_TOOL_WAIT_SEC.grok
    }),
    { access: 'read', area: 'sessions' }
  )
}
