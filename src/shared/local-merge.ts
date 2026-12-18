import { sessionWorking } from './background'
import { byId } from './by-id'
import { byGoal } from './orchestrator/queue'
import type { OrchestratorState } from './orchestrator/state'
import type {
  AppState,
  LocalMergeBar,
  LocalMergePolicy,
  LocalMergeRecord,
  Session,
  Task,
  TurnEnd
} from './types'

export function hasOrchestrator(state: AppState, projectId: string): boolean {
  return state.tasks.some((task) => task.projectId === projectId && task.orchestratorHome)
}

const DEFAULT_LOCAL_MERGE: LocalMergePolicy = 'merge'

// A saved 'orchestrator' outlives the project's orchestrator; without one it reads as the default.
export function projectLocalMerge(state: AppState, projectId: string): LocalMergePolicy {
  const chosen = byId(state.projects, projectId, 'project').overrides.localMerge
  if (chosen === undefined) return DEFAULT_LOCAL_MERGE
  return chosen === 'orchestrator' && !hasOrchestrator(state, projectId)
    ? DEFAULT_LOCAL_MERGE
    : chosen
}

// Only the author's own tasks: the orchestrator merges the tasks it leads, its home holds no work,
// and an adopted task's branch was made outside Moly. One handed over from the bar keeps it.
export function localMergeTask(task: Task): boolean {
  if (task.orchestratorHome || task.adopted) return false
  return task.builderSessionId === undefined || task.localMerge?.given === true
}

// A planner or checker works for another session, whose work is the one merged.
export function mergesOwnWork(session: Session): boolean {
  return !session.planner && !session.checker
}

// The bar shows under a session whose turn has ended, never under a planner's or a checker's.
export function offersLocalMerge(state: AppState, session: Session): boolean {
  if (!mergesOwnWork(session)) return false
  if (sessionWorking(session)) return false
  return localMergeTask(byId(state.tasks, session.taskId, 'task'))
}

export interface LocalMergeFacts {
  // The branch's tip, and its commits the folder's default branch does not have.
  tip: string
  ahead: number
  // The folder already holds the branch's changes, committed or not, as after a patch applied by hand.
  inFolder: boolean
  // Where the folder's default branch stands, and whether the folder has changes not saved in git.
  targetTip: string
  mainDirty: boolean
  orchestrator: boolean
  // The task's place in the orchestrator's merge queue; null when it is not there.
  queuePlace: number | null
}

const NONE: LocalMergeBar = { kind: 'none' }

// A merge shows under its session until hidden or the default branch moves on; a refusal and Not now
// hold only while the branch stays where they were made, and unsaved changes only while the folder
// still has some. Work not in the folder is asked about whatever the project's choice, so a turn
// end that did not merge it, a refusal or an Undo never leaves it without a bar.
export function localMergeBar(
  sessionId: string,
  policy: LocalMergePolicy,
  facts: LocalMergeFacts,
  record: LocalMergeRecord = {}
): LocalMergeBar {
  if (record.given)
    return facts.queuePlace === null ? NONE : { kind: 'given', place: facts.queuePlace }
  if (
    record.merge?.sessionId === sessionId &&
    !record.merge.hidden &&
    record.merge.commit === facts.targetTip
  )
    return { kind: 'merged' }
  if (policy === 'manual' || facts.ahead === 0) return NONE
  if (facts.inFolder) return { kind: 'in-folder' }
  const { refused } = record
  if (refused?.tip === facts.tip && (refused.kind === 'clash' || facts.mainDirty))
    return refused.kind === 'unsaved'
      ? { kind: 'unsaved', files: refused.files }
      : { kind: 'clash', files: refused.files, orchestrator: facts.orchestrator }
  if (record.notNowAt === facts.tip) return NONE
  return { kind: 'ask', ahead: facts.ahead, orchestrator: facts.orchestrator }
}

export function localMergeToHide(state: AppState, sessionId: string): LocalMergeRecord['merge'] {
  const session = state.sessions.find(({ id }) => id === sessionId)
  if (!session) return
  const merge = state.tasks.find(({ id }) => id === session.taskId)?.localMerge?.merge
  return merge?.sessionId === sessionId && !merge.hidden ? merge : undefined
}

export function hideLocalMergeOnTurnStart(state: AppState, sessionId: string): void {
  const merge = localMergeToHide(state, sessionId)
  if (merge) merge.hidden = true
}

export function endedCleanly(turn: TurnEnd): boolean {
  return turn.started && !turn.retrying && turn.stopReason === 'end_turn' && turn.error === null
}

export type TurnEndAction = 'merge' | 'hand-over' | null

// What the project's own choice does once a session's turn ends cleanly: once per branch tip, so
// neither an Undo nor a refusal is followed by the same try, and never while another session of
// the task still works, as its own turn end comes later.
export function turnEndAction(
  policy: LocalMergePolicy,
  facts: Pick<LocalMergeFacts, 'tip' | 'ahead' | 'inFolder'>,
  othersWorking: boolean,
  record: LocalMergeRecord = {}
): TurnEndAction {
  if (
    record.given ||
    othersWorking ||
    facts.ahead === 0 ||
    facts.inFolder ||
    facts.tip === record.triedAt
  )
    return null
  if (policy === 'merge') return 'merge'
  return policy === 'orchestrator' ? 'hand-over' : null
}

// Counted from 1 among the orchestrator's started tasks not merged yet, in the order it takes them.
export function queuePlace(state: OrchestratorState, molyTaskId: string): number | null {
  const queue = state.tasks
    .filter((task) => task.molyTaskId !== null && task.step !== 'merged')
    .sort(byGoal(state))
  const at = queue.findIndex((task) => task.molyTaskId === molyTaskId)
  return at === -1 ? null : at + 1
}
