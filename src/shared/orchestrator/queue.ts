import { placesLeft, resolveMacLimit, type TaskLimit } from '../task-limit'
import { withinLimits, type LimitReached } from './spend'
import type { OrchestratorState, OrchestratorTask } from './state'
import type { MachineHold } from '../core-budget'
import { heldGoalIds, waitsForSlot } from './hold'

// A started task keeps its slot while it works or waits; it frees it once ready, stuck or put aside,
// while its pull request waits for GitHub, as its builder is idle then as it is once ready, and
// while it tests again before it merges, so one long run never stops new tasks from starting.
export function needsSlot(task: OrchestratorTask): boolean {
  return (
    (task.step === 'building' || task.step === 'checking') &&
    task.check?.phase !== 'pull' &&
    !task.check?.mergeRetest
  )
}

export function holdsSlot(task: OrchestratorTask): boolean {
  return (
    needsSlot(task) &&
    task.status !== 'stuck' &&
    task.status !== 'put-aside' &&
    task.status !== 'idle'
  )
}

// A task put aside at a step that works takes a slot again when it resumes, so one must be free.
export function roomToResume(
  state: OrchestratorState,
  task: OrchestratorTask,
  room: number,
  autoCeiling: number
): boolean {
  return !needsSlot(task) || Math.min(freeSlots(state, autoCeiling), room) > 0
}

function slotsHeld(state: OrchestratorState): number {
  return state.tasks.filter(holdsSlot).length
}

export function freeSlots(state: OrchestratorState, autoCeiling: number): number {
  return placesLeft(resolveMacLimit(state.settings.tasksAtOnce, autoCeiling), slotsHeld(state))
}

// The tasks all orchestrators on this Mac may still start together under the shared ceiling. A
// project's full test run takes a place as a task does.
export function roomOnThisMac(
  ceiling: TaskLimit,
  orchestrators: readonly OrchestratorState[]
): number {
  const held = orchestrators.reduce(
    (sum, state) => sum + slotsHeld(state) + (state.fullRun.running ? 1 : 0),
    0
  )
  return placesLeft(ceiling, held)
}

// The queued tasks to start now, best first: urgent goals, then goals in order, then plan order.
// A task waits until every task it depends on is done for it, and for room under the Mac's ceiling.
// A task of a goal at its limit, or any task at the day limit, is left out before the slots are filled.
export function tasksToStart(
  state: OrchestratorState,
  room: number,
  autoCeiling: number,
  reached: readonly LimitReached[] = []
): OrchestratorTask[] {
  const free = Math.min(freeSlots(state, autoCeiling), room)
  return startable(state, reached).sort(byGoal(state)).slice(0, Math.max(0, free))
}

// A queued task of a held goal stays where it is until the goal is resumed. heldGoals: heldGoalIds.
export function mayStart(task: OrchestratorTask, heldGoals: ReadonlySet<string>): boolean {
  return isQueued(task) && !heldGoals.has(task.goalId)
}

export const isQueued = (task: OrchestratorTask | undefined): boolean =>
  task?.step === 'planning' && task.status === 'queued'

function startable(state: OrchestratorState, reached: readonly LimitReached[]): OrchestratorTask[] {
  const done = doneForDependents(state)
  const held = heldGoalIds(state)
  return state.tasks.filter(
    (task) =>
      mayStart(task, held) &&
      task.dependsOn.every((id) => done.has(id)) &&
      withinLimits(task, reached)
  )
}

// The held tasks of resumed goals that go on now, in goal order: one at a step that works takes a
// free slot, so it waits for one; the rest go on at once. A task at its goal's or the day's limit
// waits and takes no slot.
export function heldToContinue(
  state: OrchestratorState,
  room: number,
  autoCeiling: number,
  reached: readonly LimitReached[] = []
): OrchestratorTask[] {
  const held = heldGoalIds(state)
  let free = Math.min(freeSlots(state, autoCeiling), room)
  return state.tasks
    .filter((task) => waitsForSlot(task, held) && withinLimits(task, reached))
    .sort(byGoal(state))
    .filter((task) => {
      if (!needsSlot(task)) return true
      if (free <= 0) return false
      free -= 1
      return true
    })
}

export type HeldBy = 'tasksAtOnce' | 'thisMac' | MachineHold

// The project's limit is named before the Mac's: freeing a place on the Mac cannot start a task
// while its project is at its limit.
export function heldBy(
  state: OrchestratorState,
  room: number,
  machineHold: MachineHold | null,
  reached: readonly LimitReached[],
  autoCeiling: number
): HeldBy | null {
  const waiting = startable(state, reached)
  if (state.setAside || waiting.length === 0) return null
  if (freeSlots(state, autoCeiling) <= 0) return 'tasksAtOnce'
  if (room <= 0) return 'thisMac'
  return machineHold
}

// Whether the tasks that depend on it may go on: it is in main, or it is ready with nothing to
// merge and waits for the author. Put aside or not, such a task never brings them anything.
export function freesDependents(task: OrchestratorTask): boolean {
  return task.step === 'merged' || task.noChangeFound !== undefined
}

// The tasks a task depends on that have not freed it to go on.
export function unfinishedDependencies(
  state: OrchestratorState,
  task: OrchestratorTask
): OrchestratorTask[] {
  return state.tasks.filter((one) => task.dependsOn.includes(one.id) && !freesDependents(one))
}

export function doneForDependents(state: OrchestratorState): Set<string> {
  return new Set(state.tasks.filter(freesDependents).map(({ id }) => id))
}

// Urgent goals first, then goals in order; a stable sort keeps plan order within a goal.
export function byGoal(
  state: OrchestratorState
): (a: OrchestratorTask, b: OrchestratorTask) => number {
  const rank = new Map(
    state.goals.map((goal, index) => [goal.id, (goal.urgent ? 0 : state.goals.length) + index])
  )
  return (a, b) => (rank.get(a.goalId) ?? Infinity) - (rank.get(b.goalId) ?? Infinity)
}
