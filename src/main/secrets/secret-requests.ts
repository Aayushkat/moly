import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { AppState, MolyEvent, SecretRequest, SecretRequestAnswer } from '../../shared/types'
import { messageOf } from '../../shared/errors'
import { t, tEnglish } from '../../renderer/src/strings/t'
import type { MolylabContext, MolylabMcp } from '../comms/molylab-mcp'
import { awaitAuthor, type Waiting } from '../comms/author-wait'
import type { ProjectSecrets } from './project-secrets'
import { MAX_REQUESTED_SECRETS, MAX_SECRET_NAME_CHARS } from '../../shared/project-secret-limits'

export const SECRET_REQUEST_TTL_MS = 10 * 60_000
const MAX_PURPOSE_CHARS = 300

export const secretRequestSchema = z
  .object({
    names: z.array(z.string().max(MAX_SECRET_NAME_CHARS)).min(1).max(MAX_REQUESTED_SECRETS),
    purpose: z.string().trim().min(1).max(MAX_PURPOSE_CHARS)
  })
  .strict()
type Input = z.infer<typeof secretRequestSchema>

type NamedStatus = Omit<SecretRequestAnswer, 'message'>
type Result = { secrets: NamedStatus[]; message: string }

interface Pending {
  ctx: MolylabContext
  view: SecretRequest
  abort: AbortController
  // Set once the author's values passed every check; a later cancel no longer declines them.
  answering: boolean
  answer(statuses: NamedStatus[]): void
  finished: Promise<void>
}

// An agent asks for project secrets by name; the author types the values in Moly, which saves
// them through ProjectSecrets. Only names and statuses go back to the agent or out as events: a
// value lives in resolve's arguments and the secret store, nowhere else.
export class SecretRequests {
  private readonly requests = new Map<string, Pending>()
  private closed = false

  constructor(
    private readonly deps: {
      state(): AppState
      secrets: Pick<ProjectSecrets, 'save' | 'refusal'>
      emit(event: MolyEvent): void
      deliver(sessionId: string, text: string): Promise<void>
    }
  ) {}

  private context(ctx: MolylabContext): {
    session: AppState['sessions'][number]
    project: AppState['projects'][number]
  } {
    const state = this.deps.state()
    const session = state.sessions.find(({ id }) => id === ctx.callerSessionId)
    const task = state.tasks.find(({ id }) => id === session?.taskId)
    const project = state.projects.find(({ id }) => id === task?.projectId)
    if (
      this.closed ||
      !session ||
      session.removing ||
      session.supersededBy ||
      session.archivedAt ||
      !project ||
      project.spaceId !== ctx.spaceId
    )
      throw new Error(tEnglish('projectSecrets.request.unavailable'))
    return { session, project }
  }

  private checkNames(projectId: string, names: string[]): void {
    const seen = new Set<string>()
    for (const name of names) {
      const refusal = this.deps.secrets.refusal(projectId, name)
      if (refusal) throw new Error(refusal.english)
      const upper = name.toUpperCase()
      if (seen.has(upper)) throw new Error(tEnglish('projectSecrets.request.duplicate', { name }))
      seen.add(upper)
    }
  }

  pending(): SecretRequest[] {
    return [...this.requests.values()].flatMap((request) =>
      awaitsAnswer(request) ? [request.view] : []
    )
  }

  private changed(): void {
    this.deps.emit({ type: 'secret-requests', requests: this.pending() })
  }

  async request(ctx: MolylabContext, input: Input): Promise<Result | Waiting> {
    const { session, project } = this.context(ctx)
    this.checkNames(project.id, input.names)
    if ([...this.requests.values()].some(({ view }) => view.sessionId === ctx.callerSessionId))
      throw new Error(tEnglish('projectSecrets.request.pending'))
    const id = randomUUID()
    const answered = Promise.withResolvers<NamedStatus[]>()
    const finished = Promise.withResolvers<void>()
    const declined = input.names.map((name) => ({ name, status: 'declined' as const }))
    const pending: Pending = {
      ctx,
      view: {
        id,
        sessionId: ctx.callerSessionId,
        projectId: project.id,
        names: input.names,
        purpose: input.purpose
      },
      abort: new AbortController(),
      answering: false,
      answer: answered.resolve,
      finished: finished.promise
    }
    pending.abort.signal.addEventListener(
      'abort',
      () => {
        if (!pending.answering) answered.resolve(declined)
      },
      { once: true }
    )
    this.requests.set(id, pending)
    this.changed()
    return awaitAuthor({
      agent: session.agent,
      ttlMs: SECRET_REQUEST_TTL_MS,
      abort: pending.abort,
      waitingMessage: tEnglish('projectSecrets.request.waiting'),
      run: () => answered.promise.then(agentResult),
      lateAnswer: (result) =>
        tEnglish('projectSecrets.request.answer', {
          results: result.secrets.map(({ name, status }) => `${name} ${status}`).join(', '),
          note: result.message
        }),
      deliver: (text) => this.deps.deliver(ctx.callerSessionId, text),
      settled: () => {
        this.requests.delete(id)
        this.changed()
        finished.resolve()
      }
    })
  }

  /**
   * Saves the author's values and answers the agent. A refused value throws before anything is
   * saved and leaves the request waiting, so the author can correct it; the error names the
   * secret, never its value.
   */
  async resolve(id: string, values: Record<string, string> | null): Promise<SecretRequestAnswer[]> {
    const request = this.requests.get(id)
    if (!request || !awaitsAnswer(request)) throw new Error(t('projectSecrets.requestMissing'))
    const { names, projectId } = request.view
    const given = values ?? {}
    for (const name of Object.keys(given))
      if (!names.includes(name)) throw new Error(t('projectSecrets.notAsked', { name }))
    for (const [name, value] of Object.entries(given)) {
      const refusal = this.deps.secrets.refusal(projectId, name, value)
      if (refusal)
        throw new Error(t('projectSecrets.valueRefused', { name, reason: refusal.message }))
    }
    request.answering = true
    this.changed()
    const answers: SecretRequestAnswer[] = []
    for (const name of names) {
      const value = Object.hasOwn(given, name) ? given[name] : undefined
      if (value === undefined) {
        answers.push({ name, status: 'declined' })
        continue
      }
      try {
        await this.deps.secrets.save(projectId, name, value)
        answers.push({ name, status: 'saved' })
      } catch (error) {
        answers.push({ name, status: 'failed', message: messageOf(error) })
      }
    }
    request.answer(answers.map(({ name, status }) => ({ name, status })))
    await request.finished
    return answers
  }

  cancelSession(sessionId: string): void {
    for (const request of this.requests.values())
      if (request.view.sessionId === sessionId) request.abort.abort()
    this.changed()
  }

  // Declines requests whose session can no longer ask or whose project changed.
  reconcile(): void {
    for (const request of this.requests.values()) {
      if (!awaitsAnswer(request)) continue
      let current: string | null
      try {
        current = this.context(request.ctx).project.id
      } catch {
        current = null
      }
      if (current !== request.view.projectId) this.cancelSession(request.view.sessionId)
    }
  }

  dispose(): void {
    this.closed = true
    for (const request of this.requests.values()) request.abort.abort()
    this.changed()
  }

  async drain(): Promise<void> {
    await Promise.all([...this.requests.values()].map((request) => request.finished))
  }

  register(mcp: Pick<MolylabMcp, 'registerTool'>): void {
    mcp.registerTool(
      'request_secret',
      secretRequestSchema.shape,
      (ctx, input) => this.request(ctx, input),
      tEnglish('projectSecrets.request.description', { max: MAX_REQUESTED_SECRETS }),
      {
        access: 'write',
        available: (ctx) => {
          try {
            this.context(ctx)
            return true
          } catch {
            return false
          }
        }
      }
    )
  }
}

function awaitsAnswer(request: Pending): boolean {
  return !request.answering && !request.abort.signal.aborted
}

function agentResult(secrets: NamedStatus[]): Result {
  return {
    secrets,
    message: tEnglish(
      secrets.some(({ status }) => status === 'saved')
        ? 'projectSecrets.request.restart'
        : 'projectSecrets.request.noneSaved'
    )
  }
}
