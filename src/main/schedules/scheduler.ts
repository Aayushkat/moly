import { byId } from '../../shared/by-id'
import {
  MAX_MISSES,
  MAX_RUNS_PER_DAY,
  nextRunAt,
  SCHEDULE_TIME,
  sameLocalDay,
  validDays
} from '../../shared/schedule-time'
import { runState } from '../../shared/schedule-runs'
import { hasFreeAccount, type AccountUsage } from '../../shared/start-accounts'
import type {
  AppState,
  Schedule,
  RunNowOutcome,
  ScheduleInput,
  ScheduleOutcome,
  ScheduleRun,
  Session
} from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import type { SessionManager } from '../agents/session-manager'
import type { LimitService } from '../limits/limit-service'
import { accountLimits } from '../limits/switch-policy'
import type { AppNotification } from '../notifier'
import { startOptions } from '../start-options'
import type { StateStore } from '../store'

// A timer this late fired after sleep; its run is skipped, not caught up.
export const LATE_MS = 60_000
const RUN_HISTORY = 30

type Skip = Extract<ScheduleOutcome, 'working' | 'cap' | 'no-account'>

interface Power {
  on(event: 'resume', listener: () => void): unknown
  removeListener(event: 'resume', listener: () => void): unknown
}

// Runs in a row, newest first, that failed or that nobody opened. Counting stops at the first run
// someone saw and at the last resume; skipped runs and runs still working neither count nor stop it.
export function missesInARow(schedule: Schedule, sessions: Session[]): number {
  const resumed = schedule.resumedAt === null ? -Infinity : Date.parse(schedule.resumedAt)
  let count = 0
  for (const run of schedule.runs) {
    if (Date.parse(run.at) <= resumed) break
    const state = runState(run, sessions)
    if (state === 'failed' || state === 'unopened') count++
    else if (state === 'started' && !working(run, sessions)) break
  }
  return count
}

function working(run: ScheduleRun, sessions: Session[]): boolean {
  const session = sessions.find(({ id }) => id === run.sessionId)
  return session?.status === 'running' || session?.status === 'queued'
}

// Why a run due at `at` does not start: the last run still works, the day's cap is reached or
// no account of the agent is free. working tells whether a session's agent is in a turn.
export function skipReason(
  state: AppState,
  schedule: Schedule,
  at: number,
  working: (sessionId: string) => boolean,
  usage: AccountUsage
): Skip | null {
  const last = schedule.runs.find((run) => run.outcome === 'started')?.sessionId
  const session = state.sessions.find(({ id }) => id === last)
  if (
    session &&
    (working(session.id) ||
      session.status === 'running' ||
      state.pendingPrompts.some((p) => p.sessionId === session.id && p.status === 'queued'))
  )
    return 'working'
  const today = schedule.runs.filter(
    (run) =>
      (run.outcome === 'started' || run.outcome === 'failed') &&
      sameLocalDay(Date.parse(run.at), at)
  )
  if (today.length >= MAX_RUNS_PER_DAY) return 'cap'
  const { projectId } = byId(state.tasks, schedule.taskId, 'task')
  if (!hasFreeAccount(state, projectId, schedule.agent, usage)) return 'no-account'
  return null
}

function validInput({ prompt, days, time }: ScheduleInput): boolean {
  return (
    prompt.trim() !== '' &&
    days.length > 0 &&
    new Set(days).size === days.length &&
    validDays(days) &&
    SCHEDULE_TIME.test(time)
  )
}

export class Scheduler {
  private timer: NodeJS.Timeout | undefined
  private disposed = false
  private readonly due = new Map<string, number>()
  private readonly starting = new Set<string>()
  private readonly stops: (() => void)[] = []
  private readonly now: () => number

  constructor(
    private readonly deps: {
      store: StateStore
      sessions: Pick<
        SessionManager,
        'createSession' | 'enqueue' | 'removeSession' | 'isWorking' | 'onTaskRemoved'
      >
      limits: Pick<LimitService, 'all' | 'snapshot' | 'exhaustedUntil'>
      notify: (notification: AppNotification) => void
      power: Power
      failed: (error: unknown) => void
      now?: () => number
    }
  ) {
    this.now = deps.now ?? Date.now
  }

  start(): void {
    this.disposed = false
    this.stops.push(this.deps.sessions.onTaskRemoved((taskId) => this.remove(taskId)))
    this.deps.power.on('resume', this.rearm)
    this.stops.push(() => this.deps.power.removeListener('resume', this.rearm))
    this.rearm()
  }

  dispose(): void {
    this.disposed = true
    clearTimeout(this.timer)
    this.due.clear()
    for (const stop of this.stops.splice(0)) stop()
  }

  save(input: ScheduleInput): void {
    if (!validInput(input)) throw new Error(t('schedules.invalid'))
    const task = byId(this.deps.store.get().tasks, input.taskId, 'task')
    if (task.orchestratorHome) throw new Error(t('schedules.orchestratorWorktree'))
    this.deps.store.update((draft) => {
      const saved = draft.schedules.find(({ taskId }) => taskId === input.taskId)
      const fields = { ...input, days: [...input.days].sort((a, b) => a - b) }
      if (saved) Object.assign(saved, fields)
      else draft.schedules.push({ ...fields, pausedAt: null, resumedAt: null, runs: [] })
    })
    this.due.delete(input.taskId)
    this.arm()
  }

  remove(taskId: string): void {
    this.deps.store.update((draft) => {
      draft.schedules = draft.schedules.filter((s) => s.taskId !== taskId)
    })
    this.due.delete(taskId)
    this.arm()
  }

  resume(taskId: string): void {
    this.schedule(taskId)
    this.updateSchedule(taskId, (schedule) => {
      schedule.pausedAt = null
      schedule.resumedAt = new Date(this.now()).toISOString()
    })
    this.due.delete(taskId)
    this.arm()
  }

  // The person asked for it, so earlier unopened runs do not hold it back, and a refusal is only
  // answered, not kept in the history.
  async runNow(taskId: string): Promise<RunNowOutcome> {
    const at = this.now()
    return this.skip(taskId, at) ?? this.launch(taskId, at)
  }

  // From now on: whatever fell due while Moly was closed or the computer slept is skipped.
  private readonly rearm = (): void => {
    this.due.clear()
    this.arm()
  }

  private arm(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.disposed) return
    const now = this.now()
    for (const schedule of this.deps.store.get().schedules) {
      if (schedule.pausedAt !== null || this.due.has(schedule.taskId)) continue
      const at = nextRunAt(schedule, now)
      if (at !== null) this.due.set(schedule.taskId, at)
    }
    if (this.due.size === 0) return
    const earliest = Math.min(...this.due.values())
    this.timer = setTimeout(
      () => void this.fire().catch((error: unknown) => this.deps.failed(error)),
      Math.max(0, earliest - now)
    )
  }

  private async fire(): Promise<void> {
    const now = this.now()
    const dueNow = [...this.due].filter(([, at]) => at <= now)
    for (const [taskId] of dueNow) this.due.delete(taskId)
    this.arm()
    for (const [taskId, at] of dueNow) {
      if (this.disposed) return
      try {
        if (now - at > LATE_MS) this.record(taskId, { at, outcome: 'missed', sessionId: null })
        else await this.runDue(taskId, at)
      } catch (error) {
        this.deps.failed(error)
      }
    }
  }

  private async runDue(taskId: string, at: number): Promise<void> {
    const state = this.deps.store.get()
    const schedule = state.schedules.find((s) => s.taskId === taskId)
    if (!schedule || schedule.pausedAt !== null) return
    if (missesInARow(schedule, state.sessions) >= MAX_MISSES) return this.pause(taskId)
    const skipped = this.skip(taskId, at)
    if (skipped) this.record(taskId, { at, outcome: skipped, sessionId: null })
    else await this.launch(taskId, at)
  }

  private skip(taskId: string, at: number): Skip | null {
    if (this.starting.has(taskId)) return 'working'
    const state = this.deps.store.get()
    const schedule = this.schedule(taskId)
    const { spaceId } = byId(state.projects, byId(state.tasks, taskId, 'task').projectId, 'project')
    const usage = accountLimits(state, this.deps.limits, this.now, spaceId)
    return skipReason(state, schedule, at, (id) => this.deps.sessions.isWorking(id), usage)
  }

  // A schedule already paused keeps the time it paused, so a failed Run now does not move it.
  private pause(taskId: string): void {
    if (this.disposed || this.schedule(taskId).pausedAt !== null) return
    this.updateSchedule(taskId, (schedule) => {
      schedule.pausedAt = new Date(this.now()).toISOString()
    })
    this.due.delete(taskId)
    this.arm()
    this.deps.notify({
      type: 'scheduled',
      sessionId: null,
      title: t('schedules.pausedTitle', {
        task: byId(this.deps.store.get().tasks, taskId, 'task').title
      }),
      body: t('schedules.pausedBody', { count: MAX_MISSES })
    })
  }

  private async launch(taskId: string, at: number): Promise<'started' | 'failed'> {
    this.starting.add(taskId)
    try {
      const { outcome, sessionId } = await this.startSession(taskId)
      if (this.disposed) return outcome
      this.record(taskId, { at, outcome, sessionId })
      const state = this.deps.store.get()
      const schedule = state.schedules.find((s) => s.taskId === taskId)
      if (outcome === 'failed' && schedule && missesInARow(schedule, state.sessions) >= MAX_MISSES)
        this.pause(taskId)
      return outcome
    } finally {
      this.starting.delete(taskId)
    }
  }

  // The session gets the person's prompt alone, as if they had typed it. A session left without
  // its prompt is removed, so the board never shows an empty scheduled run.
  private async startSession(
    taskId: string
  ): Promise<{ outcome: 'started' | 'failed'; sessionId: string | null }> {
    const state = this.deps.store.get()
    const schedule = this.schedule(taskId)
    const task = byId(state.tasks, taskId, 'task')
    let sessionId: string | null = null
    try {
      const options = startOptions(state, this.deps.limits, {
        projectId: task.projectId,
        agent: schedule.agent
      })
      const { session } = await this.deps.sessions.createSession(taskId, schedule.agent, options)
      sessionId = session.id
      await this.deps.sessions.enqueue(session.id, {
        origin: 'user',
        text: schedule.prompt,
        startsTurn: true
      })
    } catch (error) {
      this.deps.failed(error)
      if (sessionId !== null)
        await this.deps.sessions.removeSession(sessionId).catch((e: unknown) => this.deps.failed(e))
      return { outcome: 'failed', sessionId: null }
    }
    if (this.disposed) return { outcome: 'started', sessionId }
    this.deps.notify({
      type: 'scheduled',
      sessionId,
      title: t('schedules.startedTitle', { task: task.title }),
      body: schedule.prompt
    })
    return { outcome: 'started', sessionId }
  }

  private schedule(taskId: string): Schedule {
    const schedule = this.deps.store.get().schedules.find((s) => s.taskId === taskId)
    if (!schedule) throw new Error(t('schedules.notFound'))
    return schedule
  }

  private updateSchedule(taskId: string, change: (schedule: Schedule) => void): void {
    this.deps.store.update((draft) => {
      const schedule = draft.schedules.find((s) => s.taskId === taskId)
      if (schedule) change(schedule)
    })
  }

  private record(taskId: string, run: Omit<ScheduleRun, 'at'> & { at: number }): void {
    this.updateSchedule(taskId, (schedule) => {
      const entry = { ...run, at: new Date(run.at).toISOString() }
      schedule.runs = [entry, ...schedule.runs].slice(0, RUN_HISTORY)
    })
  }
}
