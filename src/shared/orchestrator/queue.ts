import { placesLeft, resolveMacLimit, type TaskLimit } from '../task-limit'
import { withinLimits, type LimitReached } from './spend'
import type { OrchestratorState, OrchestratorTask } from './state'
import type { MachineHold } from '../core-budget'

// A started task keeps its slot while it works or waits; it frees it once ready, stuck or put aside,
// and while its pull request waits for GitHub, as its builder is idle then as it is once ready.
function needsSlot(task: OrchestratorTask): boolean {
  return (task.step === 'building' || task.step === 'checking') && task.check?.phase !== 'pull'
}

function holdsSlot(task: OrchestratorTask): boolean {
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

// Paths written differently (./src/a.ts, src//a.ts, src\\a.ts) name the same file.
function normalPath(path: string): string {
  return path
    .trim()
    .replaceAll('\\', '/')
    .split('/')
    .filter((part) => part !== '' && part !== '.')
    .join('/')
}

const UI_TEXT_FOLDERS = new Set([
  'strings',
  'locales',
  'locale',
  'i18n',
  'l10n',
  'lang',
  'translations'
])
const UI_TEXT_FILE = /\.(po|pot|strings|stringsdict|arb|xliff|xlf)$/i

// Tasks add their own entries to UI text and translation files, so sharing one rarely clashes, and a
// clash comes back at merge as a conflict. A code folder named like one is let through the same way.
function isUiText(path: string): boolean {
  const folders = path.split('/').slice(0, -1)
  return (
    UI_TEXT_FILE.test(path) || folders.some((folder) => UI_TEXT_FOLDERS.has(folder.toLowerCase()))
  )
}

function planFiles(task: OrchestratorTask): Set<string> {
  return new Set((task.files ?? []).map(normalPath).filter((path) => !isUiText(path)))
}

// A task that has started keeps its files until it is merged, also while it waits for GitHub or the
// author's Accept, so a clash never returns at merge. A task never started, even one put aside
// before it began, holds nothing; one whose merge was undone has its work back and holds its files.
// One with nothing to merge holds nothing either; sent back to its builder, it takes its files again
// and a clash with work that landed meanwhile comes back at its merge as a conflict.
function ownsItsFiles(task: OrchestratorTask): boolean {
  if (freesDependents(task)) return false
  return task.step !== 'planning' || task.putAside === 'merge-undone'
}

export interface FileClash {
  owner: OrchestratorTask
  files: string[]
}

function firstFileClash(
  state: OrchestratorState,
  task: OrchestratorTask,
  alsoTaken: readonly OrchestratorTask[]
): FileClash | undefined {
  const files = planFiles(task)
  if (files.size === 0) return undefined
  for (const other of [...state.tasks.filter(ownsItsFiles), ...alsoTaken]) {
    if (other.id === task.id) continue
    const shared = files.intersection(planFiles(other))
    if (shared.size > 0) return { owner: other, files: [...shared].sort() }
  }
  return undefined
}

// The started task whose files a queued task shares and that must be merged first, with the files
// they share; tasks without a file list never clash.
export function fileClash(state: OrchestratorState, task: OrchestratorTask): FileClash | undefined {
  return firstFileClash(state, task, [])
}

// The queued tasks to start now, best first: urgent goals, then goals in order, then plan order.
// A task waits until every task it depends on is done for it, and for room under the Mac's ceiling.
// A task of a goal at its limit, or any task at the day limit, is left out before the slots are filled.
// A task whose files another unmerged task or an earlier pick shares is skipped; later tasks go on.
export function tasksToStart(
  state: OrchestratorState,
  room: number,
  autoCeiling: number,
  reached: readonly LimitReached[] = []
): OrchestratorTask[] {
  const free = Math.min(freeSlots(state, autoCeiling), room)
  const picked: OrchestratorTask[] = []
  for (const task of startable(state, reached).sort(byGoal(state))) {
    if (picked.length >= free) break
    if (!firstFileClash(state, task, picked)) picked.push(task)
  }
  return picked
}

function startable(state: OrchestratorState, reached: readonly LimitReached[]): OrchestratorTask[] {
  const done = doneForDependents(state)
  return state.tasks.filter(
    (task) =>
      task.step === 'planning' &&
      task.status === 'queued' &&
      task.dependsOn.every((id) => done.has(id)) &&
      withinLimits(task, reached)
  )
}

export type HeldBy = 'tasksAtOnce' | 'thisMac' | MachineHold

// What keeps the queued tasks that could start from starting, when anything does; a task that waits
// for another's files is not held by a limit. The project's own limit is named before the Mac's, as
// freeing a place on the Mac would not start them while it holds.
export function heldBy(
  state: OrchestratorState,
  room: number,
  machineHold: MachineHold | null,
  reached: readonly LimitReached[],
  autoCeiling: number
): HeldBy | null {
  const waiting = startable(state, reached).filter((task) => !fileClash(state, task))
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
