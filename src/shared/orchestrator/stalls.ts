import type { AppState, Session, WorkItem } from '../types'
import { heldGoalIds } from './hold'
import { freeSlots, freesDependents, mayStart } from './queue'
import { builderIsAlive } from './reconcile'
import type { OrchestratorState, OrchestratorTask, StallRemedy } from './state'

const MINUTE_MS = 60_000

const STALL_AFTER_MS = 20 * MINUTE_MS
const QUEUE_STOPPED_AFTER_MS = 30 * MINUTE_MS
const MAX_STALL_TRIES = 2

export type TriedRemedy =
  // item: the title of the work item whose remarks are undecided.
  { kind: 'remind-remarks'; item: string } | { kind: Exclude<StallRemedy, 'remind-remarks'> }

export type StallAction =
  | TriedRemedy
  // Two tries moved nothing; after is the last remedy tried.
  | { kind: 'put-aside'; after: StallRemedy }

// What the timer remembers of a task that stood still: since when, the tries made, and the mark of
// its progress then. A different mark is movement, and starts the count over.
export interface TaskWatch {
  stalledSince: string
  tries: number
  mark: string
  last: StallRemedy | null
}

export interface StallInput {
  state: OrchestratorState
  app: Pick<AppState, 'sessions' | 'tasks' | 'pendingPrompts'>
  // Orchestrator task ids whose project tests are running now.
  testing: ReadonlySet<string>
  watches: ReadonlyMap<string, TaskWatch>
  now: string
  autoCeiling: number
}

// The tasks waiting for tasks that stalled or were put aside, and those tasks.
export interface QueueStop {
  waiting: string[]
  stalled: string[]
}

export interface StallReport {
  actions: { taskId: string; action: StallAction; stoodStillMinutes: number }[]
  // The watch of every task still being watched; the rest are dropped.
  watches: Map<string, TaskWatch>
  queue: QueueStop | null
}

export function checkStalls(input: StallInput): StallReport {
  const { state, now } = input
  const actions: StallReport['actions'] = []
  const watches = new Map<string, TaskWatch>()
  const stalled = new Set<string>()
  for (const task of state.tasks) {
    const watched = watchTask(input, task)
    if (!watched) continue
    if (watched.watch) watches.set(task.id, watched.watch)
    if (watched.stalled) stalled.add(task.id)
    if (watched.acted) actions.push({ taskId: task.id, ...watched.acted })
  }
  return { actions, watches, queue: queueStop(state, stalled, now, input.autoCeiling) }
}

interface Watched {
  watch: TaskWatch | null
  stalled: boolean
  acted: { action: StallAction; stoodStillMinutes: number } | null
}

function watchTask(input: StallInput, task: OrchestratorTask): Watched | null {
  const { state, app, testing, now } = input
  const molyTask = app.tasks.find(({ id }) => id === task.molyTaskId)
  if (task.status !== 'running' || !molyTask) return null
  const phase = task.check?.phase
  if (!(task.step === 'building' || (task.step === 'checking' && phase !== 'pull'))) return null

  const builder = app.sessions.find(({ id }) => id === molyTask.builderSessionId)
  const checkers = app.sessions.filter(
    (session) => session.checker && session.taskId === molyTask.id
  )
  const sessions = [builder, ...checkers]
  const items = builder?.work?.items ?? []
  const mark = progressMark(task, items)
  const known = input.watches.get(task.id)
  const watch = known?.mark === mark ? known : undefined

  const working =
    builderIsAlive(app, molyTask.builderSessionId) ||
    checkers.some(({ id }) => builderIsAlive(app, id)) ||
    testing.has(task.id) ||
    waitsForAuthor(state, task, sessions)
  if (working) return { watch: watch ?? null, stalled: false, acted: null }

  // The tries stay while the builder works on a reminder; idling again starts the clock afresh.
  const idleSince = Math.max(
    watch ? Date.parse(watch.stalledSince) : 0,
    ...sessions.map((session) => (session ? Date.parse(session.lastActiveAt) : 0))
  )
  const tries = watch?.tries ?? 0
  const nowMs = Date.parse(now)
  const since = idleSince || nowMs
  if (nowMs - since < STALL_AFTER_MS)
    return {
      watch: {
        stalledSince: new Date(since).toISOString(),
        tries,
        mark,
        last: watch?.last ?? null
      },
      // A task already tried stays stalled between its tries, or the queue verdict would flicker.
      stalled: tries > 0,
      acted: null
    }

  const action = remedyFor(task, builder, items, checkers)
  const stoodStillMinutes = Math.round((nowMs - since) / MINUTE_MS)
  if (
    watch?.last &&
    (tries >= MAX_STALL_TRIES || (action.kind === 'ask-why' && watch.last === 'ask-why'))
  )
    return {
      watch: null,
      stalled: true,
      acted: { action: { kind: 'put-aside', after: watch.last }, stoodStillMinutes }
    }
  return {
    watch: { stalledSince: now, tries: tries + 1, mark, last: action.kind },
    stalled: true,
    acted: { action, stoodStillMinutes }
  }
}

// Nothing works on the task. Undecided remarks come first because checks and tests cannot go on
// before the builder decides them. A builder that is gone, was quit or left a work item half built
// stopped mid-work; with no rule explaining the stall the builder is asked, once.
function remedyFor(
  task: OrchestratorTask,
  builder: Session | undefined,
  items: readonly WorkItem[],
  checkers: readonly Session[]
): TriedRemedy {
  const undecided = items.find(
    (item) => (item.state === 'checking' || item.state === 'stuck') && hasUndecidedRemarks(item)
  )
  if (undecided) return { kind: 'remind-remarks', item: undecided.title }
  const phase = task.check?.phase
  if (phase === 'checks')
    return {
      kind: checkers.some(({ status }) => status === 'error')
        ? 'replace-checkers'
        : 'restart-checks'
    }
  if (task.step === 'checking' && (phase ?? 'tests') === 'tests') return { kind: 'rerun-tests' }
  const stoppedMidWork =
    !builder ||
    Boolean(builder.quitWork) ||
    builder.status === 'error' ||
    items.some(({ state }) => state === 'building')
  return { kind: stoppedMidWork ? 'continue-builder' : 'ask-why' }
}

function hasUndecidedRemarks({ counts }: WorkItem): boolean {
  return counts.found > counts.outside + counts.applied + counts.rejected
}

// Real movement only: a task's step and round, and each work item's state, steps, fixes and decisions.
// A session turn is no movement, or the reminder the timer sends would hide the stall it answers.
function progressMark(task: OrchestratorTask, items: readonly WorkItem[]): string {
  return JSON.stringify([
    task.step,
    task.check ?? null,
    task.tests ?? null,
    items.map((item) => [
      item.id,
      item.state,
      item.fixes,
      item.steps.map((step) => [step.skill, step.status, step.findings]),
      item.counts
    ])
  ])
}

function waitsForAuthor(
  state: OrchestratorState,
  task: OrchestratorTask,
  sessions: readonly (Session | undefined)[]
): boolean {
  return (
    state.questions.some((question) => question.taskId === task.id && question.answer === null) ||
    state.stops.some((stop) => stop.taskId === task.id && stop.resolution === null) ||
    sessions.some((session) => Boolean(session?.pendingQuestion || session?.operatorWait))
  )
}

function queueStop(
  state: OrchestratorState,
  stalled: ReadonlySet<string>,
  now: string,
  autoCeiling: number
): QueueStop | null {
  const started = state.log.filter(({ type }) => type === 'task-started').at(-1)?.at
  if (!started || freeSlots(state, autoCeiling) + stalled.size <= 0) return null
  if (Date.parse(now) - Date.parse(started) < QUEUE_STOPPED_AFTER_MS) return null
  const byId = new Map(state.tasks.map((task) => [task.id, task]))
  const stopped = new Map<string, string>()
  const held = heldGoalIds(state)
  const waiting = state.tasks.filter((task) => {
    if (!mayStart(task, held)) return false
    return reachesStopped(task, byId, stalled, stopped, new Set())
  })
  if (waiting.length === 0) return null
  return {
    waiting: waiting.map(({ title }) => title),
    stalled: [...stopped.values()]
  }
}

// Whether a task needs, directly or through others, one that stalled or was put aside; those are
// added to stopped.
function reachesStopped(
  task: OrchestratorTask,
  byId: ReadonlyMap<string, OrchestratorTask>,
  stalled: ReadonlySet<string>,
  stopped: Map<string, string>,
  seen: Set<string>
): boolean {
  let reaches = false
  for (const id of task.dependsOn) {
    const dependency = byId.get(id)
    if (!dependency || freesDependents(dependency) || seen.has(id)) continue
    seen.add(id)
    const isStopped =
      stalled.has(id) || dependency.status === 'stuck' || dependency.status === 'put-aside'
    if (isStopped) stopped.set(id, dependency.title)
    if (isStopped || reachesStopped(dependency, byId, stalled, stopped, seen)) reaches = true
  }
  return reaches
}
