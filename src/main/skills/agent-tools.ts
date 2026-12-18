import { randomUUID } from 'node:crypto'
import { dirname, basename, join } from 'node:path'
import { lstat, realpath } from 'node:fs/promises'
import { z } from 'zod'
import type {
  AppState,
  MolyEvent,
  PlacementState,
  SkillRequest,
  SkillRequestStatus,
  SkillSource,
  SkillTarget
} from '../../shared/types'
import { MAX_TOOL_WAIT_SEC, type MolylabContext, type MolylabMcp } from '../comms/molylab-mcp'
import { messageOf } from '../../shared/errors'
import {
  skillAccessAllows,
  sessionSkillTarget,
  visibleSkillTargets,
  skillDestinationsOverlap
} from './agent-policy'
import { t, tEnglish } from '../../renderer/src/strings/t'
import { agentErrorText, LocalizedError } from '../../shared/localized-error'
import { unlessCode } from '../errno'
import { paths } from '../paths'
import { checkFolders, SkillTargetUnavailable } from './placement'
import { libraryEntry, libraryFolder, readLibraryIndex, type LibraryEntry } from './library-index'
import { readSkillMeta } from './skill-meta'
import { classifyPlacement, recordedPlacementState, SKILL_NAME_PATTERN } from './placement-state'
import { hashSkillFolder } from './content-hash'
import { findSkills, SKILL_MARKERS } from './discover'
import { skillTargets, skillTargetId } from './targets'
import { placementService } from './placement-service'
import { importedSource } from './import-skills'
import { parseSkillGitUrl, withGitSkills } from './sources/git'

const name = z.string().max(200).regex(SKILL_NAME_PATTERN)
export const skillRequestSchema = z
  .object({
    name,
    git: z.string().min(1).max(2000).optional(),
    target: z.enum(['space', 'project'])
  })
  .strict()
type Input = z.infer<typeof skillRequestSchema>
type Result = { status: SkillRequestStatus; message?: string }
export const SKILL_REQUEST_TTL_MS = 10 * 60_000
interface LibrarySkill {
  name: string
  description: string
  tags: string[]
  source: ReturnType<SkillAgentTools['source']>
}
interface Preview {
  folder: string
  source: SkillSource
  prepared: boolean
}
interface RequestContext {
  state: AppState
  session: AppState['sessions'][number]
  task: AppState['tasks'][number]
  project: AppState['projects'][number]
  space: AppState['spaces'][number]
}
type RequestTarget = RequestContext & { target: SkillTarget }
interface Pending {
  id: string
  ctx: MolylabContext
  input: Input
  initial: RequestTarget
  view?: SkillRequest
  abort: AbortController
  targetLabel: string | null
  decision: Promise<boolean>
  decide(allow: boolean): void
  finished: Promise<void>
}

export class SkillAgentTools {
  private readonly requests = new Map<string, Pending>()
  private closed = false

  constructor(
    private readonly deps: {
      state(): AppState
      skills: ReturnType<typeof placementService>
      env(): Promise<NodeJS.ProcessEnv>
      emit(event: MolyEvent): void
      deliver(sessionId: string, text: string): Promise<void>
    }
  ) {}

  private access(write = false): void {
    if (this.closed || !skillAccessAllows(this.deps.state().settings.skillAgentAccess, write))
      throw new Error(tEnglish('skillTools.unavailable'))
  }

  private context(ctx: MolylabContext): RequestContext {
    const state = this.deps.state()
    const session = state.sessions.find(({ id }) => id === ctx.callerSessionId)
    const task = state.tasks.find(({ id }) => id === session?.taskId)
    const project = state.projects.find(({ id }) => id === task?.projectId)
    const space = state.spaces.find(({ id }) => id === project?.spaceId)
    if (
      !session ||
      session.removing ||
      session.supersededBy ||
      session.archivedAt ||
      !task ||
      !project ||
      !space ||
      space.id !== ctx.spaceId
    )
      throw new Error(tEnglish('skillTools.unavailable'))
    return { state, session, task, project, space }
  }

  private target(ctx: MolylabContext, input: Input): RequestTarget {
    const context = this.context(ctx)
    const target = sessionSkillTarget(
      skillTargets(context.state),
      {
        spaceId: context.space.id,
        projectId: context.project.id,
        vendor: context.session.agent
      },
      input.target
    )
    if (!target) throw new SkillTargetUnavailable()
    return { ...context, target }
  }

  private async destination(folder: string): Promise<string> {
    const resolved = await unlessCode('ENOENT', null, realpath(folder))
    if (resolved !== null) return resolved
    return join(await this.destination(dirname(folder)), basename(folder))
  }

  private async checkDestination(state: AppState, target: SkillTarget): Promise<void> {
    await checkFolders(target.skillsDir, 'allow')
    const destination = await this.destination(target.skillsDir)
    for (const other of skillTargets(state)) {
      if (skillTargetId(other) === skillTargetId(target)) continue
      if (skillDestinationsOverlap(destination, await this.destination(other.skillsDir)))
        throw new SkillTargetUnavailable()
    }
  }

  async list(ctx: MolylabContext): Promise<LibrarySkill[]> {
    this.access()
    this.context(ctx)
    const index = await readLibraryIndex(paths.skillsLibrary())
    return Promise.all(
      Object.entries(index.skills)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(async ([key, entry]) => {
          const meta = await this.metadata(await this.libraryFolder(key))
          if (!meta.ok) throw new LocalizedError('skillTools.failed')
          return {
            name: key,
            description: meta.description,
            tags: entry.tags,
            source: this.source(entry.source)
          }
        })
    )
  }

  private async libraryEntry(skill: string): Promise<LibraryEntry> {
    const index = await readLibraryIndex(paths.skillsLibrary())
    try {
      return libraryEntry(index, skill)
    } catch (cause) {
      throw new LocalizedError('skillTools.missing', {}, { cause })
    }
  }

  private async libraryFolder(skill: string): Promise<string> {
    name.parse(skill)
    try {
      return await libraryFolder(paths.skillsLibrary(), skill)
    } catch (cause) {
      throw new LocalizedError('skillTools.failed', {}, { cause })
    }
  }

  private async metadata(folder: string): ReturnType<typeof readSkillMeta> {
    for (const marker of SKILL_MARKERS) {
      const info = await unlessCode('ENOENT', null, lstat(join(folder, marker)))
      if (info && !info.isFile()) throw new LocalizedError('skillTools.failed')
    }
    return readSkillMeta(folder)
  }

  private source(
    source: SkillSource
  ): { kind: SkillSource['kind'] } | Extract<SkillSource, { kind: 'git' }> {
    if (source.kind !== 'git') return { kind: source.kind }
    const { url } = parseSkillGitUrl(source.url)
    return {
      kind: source.kind,
      url,
      ref: source.ref,
      subpath: source.subpath,
      commit: source.commit
    }
  }

  async status(
    ctx: MolylabContext,
    skill: string
  ): Promise<
    { target: 'space' | 'project'; vendor: SkillTarget['vendor']; state: PlacementState }[]
  > {
    this.access()
    const { state, space, project } = this.context(ctx)
    const entry = await this.libraryEntry(skill)
    const hash = await hashSkillFolder(await this.libraryFolder(skill))
    return Promise.all(
      visibleSkillTargets(skillTargets(state), space, project.id).map(async (target) => {
        const placement = await recordedPlacementState(
          await classifyPlacement(target.skillsDir, skill, hash),
          target.skillsDir,
          entry.placements?.includes(target.skillsDir) ?? false
        )
        return {
          target: target.scope.kind === 'base' ? 'space' : target.scope.kind,
          vendor: target.vendor,
          state: placement
        }
      })
    )
  }

  pending(): SkillRequest[] {
    return [...this.requests.values()].flatMap(({ view }) => (view ? [view] : []))
  }

  private changed(): void {
    this.deps.emit({ type: 'skill-requests', requests: this.pending() })
  }

  async request(
    ctx: MolylabContext,
    input: Input
  ): Promise<Result | { status: 'waiting'; message: string }> {
    this.access(true)
    const initial = this.target(ctx, input)
    if (input.git) parseSkillGitUrl(input.git)
    if (
      [...this.requests.values()].some(
        (request) => request.ctx.callerSessionId === ctx.callerSessionId
      )
    )
      throw new Error(tEnglish('skillTools.pending'))
    const id = randomUUID()
    const decision = Promise.withResolvers<boolean>()
    const finished = Promise.withResolvers<void>()
    const pending: Pending = {
      id,
      ctx,
      input,
      initial,
      decision: decision.promise,
      decide: decision.resolve,
      finished: finished.promise,
      targetLabel: null,
      abort: new AbortController()
    }
    pending.abort.signal.addEventListener('abort', () => decision.resolve(false), { once: true })
    this.requests.set(id, pending)
    const expiry = setTimeout(() => pending.abort.abort(), SKILL_REQUEST_TTL_MS)
    expiry.unref()
    let returnedWaiting = false
    const cap = MAX_TOOL_WAIT_SEC[initial.session.agent] * 1000
    const waiting = Promise.withResolvers<{ status: 'waiting'; message: string }>()
    const timer =
      cap < SKILL_REQUEST_TTL_MS
        ? setTimeout(() => {
            returnedWaiting = true
            waiting.resolve({ status: 'waiting', message: tEnglish('skillTools.waiting') })
          }, cap)
        : undefined
    timer?.unref()
    const outcome = this.runRequest(pending)
      .then(async (result) => {
        clearTimeout(timer)
        if (returnedWaiting) {
          try {
            await this.deps.deliver(
              ctx.callerSessionId,
              tEnglish('skillTools.answer', {
                name: input.name,
                message: result.message ?? tEnglish('skillTools.denied')
              })
            )
          } catch (error) {
            console.error(error)
          }
        }
        return result
      })
      .finally(() => {
        clearTimeout(expiry)
        clearTimeout(timer)
        this.requests.delete(id)
        this.changed()
        finished.resolve()
      })
    if (!timer) return outcome
    return Promise.race([outcome, waiting.promise])
  }

  private async preparePreview(
    input: Input,
    git?: { folder: string; source: SkillSource }
  ): Promise<Preview> {
    const source = git?.source ?? (await this.libraryEntry(input.name)).source
    const folder = git?.folder ?? (await this.libraryFolder(input.name))
    for (const skill of await findSkills(folder)) {
      const meta = await this.metadata(skill.folder)
      if (meta.ok && meta.name === input.name && (git || skill.folder === folder)) {
        return {
          folder: skill.folder,
          prepared: !!git,
          source: importedSource(source, folder, skill.folder)
        }
      }
    }
    throw new LocalizedError('skillTools.missing')
  }

  private async runRequest(pending: Pending): Promise<Result> {
    const { id, input, abort } = pending
    let result: Result
    // The card shows a failure in Moly's language; the agent reads it in English.
    let shown: Result | undefined
    try {
      if (input.git) {
        const index = await readLibraryIndex(paths.skillsLibrary())
        if (Object.hasOwn(index.skills, input.name)) throw new LocalizedError('skillTools.exists')
        result = await withGitSkills(
          input.git,
          await this.deps.env(),
          async (folder, source) =>
            this.review(pending, await this.preparePreview(input, { folder, source })),
          undefined,
          abort.signal
        )
      } else result = await this.review(pending, await this.preparePreview(input))
    } catch (error) {
      if (abort.signal.aborted) result = { status: 'denied' }
      else if (error instanceof Error) {
        result = { status: 'failed', message: agentErrorText(error) }
        shown = { status: 'failed', message: error.message }
      } else result = { status: 'failed', message: messageOf(error) }
    }
    this.deps.emit({
      type: 'skill-request-result',
      sessionId: pending.ctx.callerSessionId,
      id,
      name: input.name,
      targetLabel: pending.targetLabel,
      ...(shown ?? result)
    })
    return result
  }

  private unchangedTarget({ ctx, input, initial }: Pending): RequestTarget {
    this.access(true)
    const current = this.target(ctx, input)
    if (
      current.target.skillsDir !== initial.target.skillsDir ||
      skillTargetId(current.target) !== skillTargetId(initial.target) ||
      current.task.id !== initial.task.id ||
      current.project.id !== initial.project.id
    )
      throw new LocalizedError('skillTools.changed')
    return current
  }

  private async review(pending: Pending, preview: Preview): Promise<Result> {
    const { id, input, ctx, initial, decision } = pending
    const { folder, source, prepared } = preview
    const validate = async (): Promise<void> => {
      const current = this.unchangedTarget(pending)
      if (pending.abort.signal.aborted) throw new LocalizedError('skillTools.changed')
      await this.checkDestination(current.state, current.target)
    }
    if (pending.abort.signal.aborted) return { status: 'denied' }
    await validate()
    const hash = await hashSkillFolder(folder)
    const meta = await this.metadata(folder)
    if (hash !== (await hashSkillFolder(folder))) throw new LocalizedError('skillTools.changed')
    if (!meta.ok || meta.name !== input.name) throw new LocalizedError('skillTools.failed')
    await validate()
    pending.targetLabel = `${input.target === 'space' ? initial.space.name : initial.project.name} · ${t(`vendor.${initial.target.vendor}`)}`
    pending.view = {
      id,
      sessionId: ctx.callerSessionId,
      name: input.name,
      description: meta.description,
      source:
        source.kind === 'git'
          ? `${source.url}${source.subpath ? ` / ${source.subpath}` : ''} · ${source.commit}`
          : t('skillTools.library'),
      targetId: skillTargetId(initial.target),
      targetLabel: pending.targetLabel,
      markdown: meta.text
    }
    this.changed()
    if (!(await decision) || pending.abort.signal.aborted) return { status: 'denied' }
    await this.deps.skills.approve({
      name: input.name,
      targetId: skillTargetId(initial.target),
      hash,
      validate,
      actor: {
        kind: 'session',
        sessionId: initial.session.id,
        spaceId: initial.space.id,
        projectId: initial.project.id,
        taskId: initial.task.id,
        agent: initial.session.agent
      },
      prepared: prepared ? { folder, source } : undefined
    })
    return {
      status: 'allowed',
      message: tEnglish(
        initial.session.agent === 'grok' ? 'skillTools.allowedGrok' : 'skillTools.allowed'
      )
    }
  }

  async resolve(id: string, allow: boolean): Promise<void> {
    const request = this.requests.get(id)
    if (!request?.view) throw new Error(t('skillTools.requestMissing'))
    request.view = undefined
    request.decide(allow)
    this.changed()
    await request.finished
  }

  private cancel(request: Pending): void {
    request.abort.abort()
    request.view = undefined
  }

  cancelSession(sessionId: string): void {
    for (const request of this.requests.values())
      if (request.ctx.callerSessionId === sessionId) this.cancel(request)
    this.changed()
  }

  reconcile(): void {
    for (const request of this.requests.values()) {
      try {
        this.unchangedTarget(request)
      } catch {
        this.cancelSession(request.ctx.callerSessionId)
      }
    }
  }

  dispose(): void {
    this.closed = true
    for (const request of this.requests.values()) this.cancel(request)
    this.changed()
  }

  async drain(): Promise<void> {
    await Promise.all([...this.requests.values()].map((request) => request.finished))
  }

  register(mcp: Pick<MolylabMcp, 'registerTool'>): void {
    const available =
      (write = false) =>
      (ctx: MolylabContext): boolean => {
        try {
          this.access(write)
          this.context(ctx)
          return true
        } catch {
          return false
        }
      }
    mcp.registerTool(
      'list_skills',
      {},
      (ctx) => this.list(ctx),
      tEnglish('skillTools.listDescription'),
      { available: available(), access: 'read', area: 'skills' }
    )
    mcp.registerTool(
      'skill_status',
      { name },
      (ctx, input) => this.status(ctx, input.name),
      tEnglish('skillTools.statusDescription'),
      { available: available(), access: 'read', area: 'skills' }
    )
    mcp.registerTool(
      'request_skill',
      skillRequestSchema.shape,
      (ctx, input) => this.request(ctx, input),
      tEnglish('skillTools.requestDescription'),
      { available: available(true), access: 'write', area: 'skills' }
    )
  }
}
