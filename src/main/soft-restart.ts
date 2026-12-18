import type { AppState, BackgroundItem } from '../shared/types'
import { plural, t } from '../renderer/src/strings/t'

export const STEP_LIMIT_MS = 10_000
export const PREPARE_LIMIT_MS = 40_000
export const SAVE_LIMIT_MS = 20_000

export interface WorkingSession {
  id: string
  space: string
  name: string
  turn: boolean
  work: string[]
}

export function workingSessions(
  state: AppState,
  activity: (id: string) => { turn: boolean; background: BackgroundItem[]; live: boolean }
): WorkingSession[] {
  return state.sessions.flatMap((session) => {
    if (session.removing || session.archivedAt || session.supersededBy) return []
    const current = activity(session.id)
    const queued = state.pendingPrompts.filter(
      (prompt) => prompt.sessionId === session.id && prompt.status === 'queued'
    ).length
    const work = [
      ...(current.turn ? [t('quit.turn')] : []),
      ...current.background.map((item) => item.command || item.name || t('quit.background')),
      ...(current.live && !current.background.length ? [t('quit.background')] : []),
      ...(queued ? [plural('quit.queued', queued)] : [])
    ]
    if (!work.length) return []
    const task = state.tasks.find(({ id }) => id === session.taskId)
    const project = state.projects.find(({ id }) => id === task?.projectId)
    const space = state.spaces.find(({ id }) => id === project?.spaceId)
    return [
      { id: session.id, name: session.name, space: space?.name ?? '', turn: current.turn, work }
    ]
  })
}

export type ExitMode = 'restart' | 'soft-quit' | 'quit'
export type QuitChoice = Exclude<ExitMode, 'restart'> | 'cancel'
// A shutdown exit has nobody at the screen, so it must not wait on a dialog.
export type ExitKind = 'relaunch' | 'quit' | 'shutdown'
// A system shutdown, restart or logout quits softly without asking.
export type QuitRequest = 'ask' | 'restart' | 'shutdown'

export type RestartStepId = 'turns' | 'background' | 'saving' | 'restarting'
export type RestartStepState = 'pending' | 'running' | 'done' | 'skipped'

export interface RestartProgress {
  steps: { id: RestartStepId; state: RestartStepState }[]
  turns: { sessions: string[]; deadline: number } | null
  quit: boolean
}

export class RestartCancelled extends Error {}

export interface PrepareHooks {
  waitTurns: (limitMs: number) => void
  stopBackground: () => void
  skipTurns: AbortSignal
  cancel: AbortSignal
}

const SKIPPED = Symbol('skipped')

// A step that runs over its limit is skipped, so one stuck step cannot hold the restart.
export async function bounded<T>(
  name: string,
  limitMs: number,
  work: () => Promise<T>,
  log: (line: string) => void
): Promise<T | undefined> {
  const started = Date.now()
  const elapsed = (): string => `${Date.now() - started} ms`
  log(`${name} started`)
  const timeout = Promise.withResolvers<typeof SKIPPED>()
  const timer = setTimeout(() => timeout.resolve(SKIPPED), limitMs)
  try {
    const result = await Promise.race([work(), timeout.promise])
    if (result === SKIPPED) {
      log(`${name} skipped after ${elapsed()}`)
      return undefined
    }
    log(`${name} finished in ${elapsed()}`)
    return result
  } catch (error) {
    log(`${name} ${error instanceof RestartCancelled ? 'cancelled' : 'failed'} after ${elapsed()}`)
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export interface StopProblem {
  message: string
  detail?: string
}

const STEPS: RestartStepId[] = ['turns', 'background', 'saving', 'restarting']

export class QuitController {
  private busy = false
  private systemShutdown = false
  private choosing: AbortController | null = null
  private run: { skipTurns: AbortController; cancel: AbortController } | null = null
  private progress: RestartProgress | null = null
  private began = new Map<RestartStepId, number>()
  private log: (line: string) => void = () => {}
  constructor(
    private readonly deps: {
      working: () => WorkingSession[]
      choose: (sessions: WorkingSession[], signal: AbortSignal) => Promise<QuitChoice>
      prepare: (mode: ExitMode, hooks: PrepareHooks) => Promise<void>
      recordQuit: () => void
      stop: () => Promise<StopProblem[]>
      exit: (kind: ExitKind, problems: StopProblem[]) => Promise<void>
      present: (progress: RestartProgress | null) => void
      focus: () => void
      log: (line: string) => void
      report: (error: unknown) => void
    }
  ) {}

  // A quit or restart is under way.
  get running(): boolean {
    return this.busy
  }

  restartNow(): void {
    this.run?.skipTurns.abort()
  }

  cancel(): void {
    if (this.systemShutdown) return
    const waiting = this.progress?.steps.some(
      ({ id, state }) => id === 'turns' && state === 'running'
    )
    if (waiting) this.run?.cancel.abort(new RestartCancelled())
  }

  async request(kind: QuitRequest = 'ask'): Promise<void> {
    if (kind === 'shutdown') {
      this.systemShutdown = true
      this.choosing?.abort()
      if (this.progress && !this.progress.quit)
        this.deps.present((this.progress = { ...this.progress, quit: true }))
    }
    if (this.busy) {
      if (kind !== 'shutdown') this.deps.focus()
      return
    }
    this.busy = true
    const run = { skipTurns: new AbortController(), cancel: new AbortController() }
    this.run = run
    try {
      const sessions = this.deps.working()
      const mode = await this.mode(kind, sessions)
      if (!mode) return
      const soft = mode !== 'quit'
      const log = (line: string): void =>
        this.deps.log(`${mode === 'restart' ? 'Restart' : 'Quit'}: ${line}`)
      this.log = log
      if (soft) this.open(mode === 'soft-quit')
      const turning = sessions.filter(({ turn }) => turn).map(({ name }) => name)
      const hooks: PrepareHooks = {
        skipTurns: run.skipTurns.signal,
        cancel: run.cancel.signal,
        waitTurns: (limitMs) => {
          if (!turning.length) return
          this.setStep('turns', 'running', { sessions: turning, deadline: Date.now() + limitMs })
        },
        stopBackground: () => {
          this.setStep('turns', 'done')
          this.setStep('background', 'running')
        }
      }
      const prepared = await bounded(
        'preparing',
        PREPARE_LIMIT_MS,
        () => this.deps.prepare(mode, hooks).then(() => true),
        log
      )
      this.settle(['turns', 'background'], prepared ? 'done' : 'skipped')
      // stop() removes the shutdown listener, so this is the last moment a shutdown can arrive.
      if (mode === 'restart' && this.systemShutdown) this.deps.recordQuit()
      this.setStep('saving', 'running')
      const problems = await bounded('saving', SAVE_LIMIT_MS, () => this.deps.stop(), log)
      this.setStep('saving', problems ? 'done' : 'skipped')
      this.setStep('restarting', 'running')
      await this.deps.exit(
        this.systemShutdown ? 'shutdown' : mode === 'restart' ? 'relaunch' : 'quit',
        problems ?? []
      )
    } catch (error) {
      if (!(error instanceof RestartCancelled)) this.deps.report(error)
    } finally {
      this.run = null
      this.progress = null
      this.deps.present(null)
      this.busy = false
      this.systemShutdown = false
    }
  }

  private async mode(kind: QuitRequest, sessions: WorkingSession[]): Promise<ExitMode | null> {
    if (kind === 'restart') return 'restart'
    if (kind === 'shutdown') return 'soft-quit'
    if (!sessions.length) return 'quit'
    const choosing = new AbortController()
    this.choosing = choosing
    try {
      const choice = await this.deps.choose(sessions, choosing.signal)
      if (this.systemShutdown) return 'soft-quit'
      return choice === 'cancel' ? null : choice
    } finally {
      this.choosing = null
    }
  }

  private open(quit: boolean): void {
    this.began.clear()
    this.progress = { steps: STEPS.map((id) => ({ id, state: 'pending' })), turns: null, quit }
    this.deps.present(this.progress)
  }

  private setStep(id: RestartStepId, state: RestartStepState, turns = this.progress?.turns): void {
    if (!this.progress) return
    this.logStep(id, state)
    const steps = this.progress.steps.map((step) => (step.id === id ? { id, state } : step))
    this.deps.present((this.progress = { ...this.progress, steps, turns: turns ?? null }))
  }

  private settle(ids: RestartStepId[], state: RestartStepState): void {
    for (const id of ids) {
      const step = this.progress?.steps.find((candidate) => candidate.id === id)
      if (step?.state !== 'done' && step?.state !== 'skipped') this.setStep(id, state)
    }
  }

  private logStep(id: RestartStepId, state: RestartStepState): void {
    if (id === 'saving') return
    if (state === 'running') {
      this.began.set(id, Date.now())
      this.log(`${id} started`)
      return
    }
    const started = this.began.get(id)
    if (started === undefined || (state !== 'done' && state !== 'skipped')) return
    this.began.delete(id)
    this.log(
      `${id} ${state === 'done' ? 'finished in' : 'skipped after'} ${Date.now() - started} ms`
    )
  }
}
