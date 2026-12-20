import { t } from '../../renderer/src/strings/t'
import { byId } from '../by-id'
import { READY_BRANCH } from './landing'
import { doneForDependents } from './queue'
import type {
  GoalSource,
  OrchestratorSettings,
  OrchestratorState,
  OrchestratorTask,
  UndoStep
} from './state'

// Ready, with a worktree, and not waiting for the author.
export function mergeable(task: OrchestratorTask): boolean {
  return task.step === 'ready' && task.status === 'idle' && task.molyTaskId !== null
}

// Took in its target at the head of the merge queue and has not passed or failed its tests since.
export function retestsForMerge(task: OrchestratorTask): boolean {
  return task.check?.mergeRetest !== undefined
}

// Ready and found with nothing to merge, so it waits for the author to close it as done or send it
// back; a task put aside or at work again does not.
export function awaitsNoChangeDecision(
  task: OrchestratorTask
): task is OrchestratorTask & { noChangeFound: { reason: string; at: string } } {
  return task.step === 'ready' && task.status === 'idle' && task.noChangeFound !== undefined
}

// The tasks Accept merges, one at a time: those it depends on that are not done for it yet, in plan
// order, then the task itself.
export function acceptOrder(
  state: OrchestratorState,
  taskId: string
): { order: OrchestratorTask[] } | { refusal: string } {
  const task = byId(state.tasks, taskId, 'orchestratorTask')
  if (!mergeable(task)) return { refusal: t('orchestrator.acceptRefused.notReady') }
  const needed = withDependencies(state, taskId)
  const done = doneForDependents(state)
  const order = state.tasks.filter(
    (one) => needed.has(one.id) && (one.id === taskId || !done.has(one.id))
  )
  const waiting = order.find((one) => !mergeable(one))
  if (waiting)
    return {
      refusal: t('orchestrator.acceptRefused.waitsFor', {
        title: task.title,
        dependency: waiting.title
      })
    }
  return { order }
}

// The task and every task it depends on, directly or through others. A task depends only on tasks
// before it, so walking back from it finds them all.
function withDependencies(state: OrchestratorState, taskId: string): Set<string> {
  const needed = new Set([taskId])
  for (const one of state.tasks.toReversed())
    if (needed.has(one.id)) for (const id of one.dependsOn) needed.add(id)
  return needed
}

// Ready tasks merge without the author only on full autopilot with the switch on; a project whose
// merge policy is manual only still waits for Accept.
export function mergesOnItsOwn(settings: OrchestratorSettings): boolean {
  return settings.autopilot === 'full' && settings.mergeOnItsOwn
}

export type FolderProblem = 'mainDirty' | 'detached' | 'notOnTarget'

// A merge into the project folder and its Undo need it clean and on the branch the merge is in.
export function folderProblem(
  folder: { current: string | null; mainDirty: boolean },
  target: string
): FolderProblem | null {
  if (folder.mainDirty) return 'mainDirty'
  if (folder.current === null) return 'detached'
  if (folder.current !== target) return 'notOnTarget'
  return null
}

export function folderRefusal(
  folder: { current: string | null; mainDirty: boolean },
  target: string,
  refused: 'orchestrator.acceptRefused' | 'orchestrator.undo.refused' | 'localMerge.undo.refused'
): string | null {
  const problem = folderProblem(folder, target)
  if (problem === null) return null
  return t(`${refused}.${problem}`, { current: folder.current ?? '', target })
}

// What a ready task with nothing to merge does: finish as done, or wait for the author to decide.
export type UnchangedMode = 'close' | 'ask'

// It finishes on its own, except in a goal from a tracker ticket: finishing it closes the ticket,
// so the author decides. Only Close removes the worktree of a task held for the author, so a held
// task without one already had Close choose done.
export function unchangedMode(
  source: GoalSource,
  task: Pick<OrchestratorTask, 'noChangeFound'>,
  worktreeGone: boolean
): UnchangedMode {
  if (source.kind !== 'ticket') return 'close'
  return task.noChangeFound !== undefined && worktreeGone ? 'close' : 'ask'
}

// A ready task merges only with the author's Accept when autopilot does not merge on its own, no
// tests checked it, or it has nothing to merge and waits for the author to close it.
export function waitsForAccept(state: OrchestratorState, task: OrchestratorTask): boolean {
  return acceptReason(state, task) !== null
}

export type AcceptReason = 'noChange' | 'untested' | 'mergeOff'

export function acceptReason(
  state: OrchestratorState,
  task: OrchestratorTask
): AcceptReason | null {
  if (task.step !== 'ready') return null
  if (task.noChangeFound !== undefined) return 'noChange'
  if (task.untested === true) return 'untested'
  return mergesOnItsOwn(state.settings) ? null : 'mergeOff'
}

// Ready tasks free to merge whose dependencies are all done for them, whether or not
// they wait for the author's Accept. One found with nothing to merge is left for the author to close.
export function unblockedReady(state: OrchestratorState): OrchestratorTask[] {
  const done = doneForDependents(state)
  return state.tasks.filter(
    (task) =>
      mergeable(task) &&
      task.noChangeFound === undefined &&
      task.dependsOn.every((id) => done.has(id))
  )
}

export interface UndoFacts {
  // The branch the project folder is on; null when detached.
  current: string | null
  mainDirty: boolean
  // The target's commit now, and whether the merge commit is still in its history.
  targetTip: string
  inMain: boolean
  // The task's branch now; null when it is gone, as it is once the merge cleaned up.
  branchTip: string | null
}

// Undo this merge takes out only what Moly merged on this Mac; a pull request is undone on GitHub.
export function noUndoRecord(task: OrchestratorTask): string {
  const { pull, title } = task
  if (task.step === 'merged' && task.noChange)
    return t('orchestrator.undo.refused.noChange', { title })
  return task.step === 'merged' && pull
    ? t('orchestrator.undo.refused.pullRequest', { title, number: pull.number })
    : t('orchestrator.undo.refused.noRecord', { title })
}

export function undoStep(
  state: OrchestratorState,
  taskId: string,
  facts: UndoFacts
): { step: UndoStep } | { refusal: string } {
  const task = byId(state.tasks, taskId, 'orchestratorTask')
  const { merge, title } = task
  if (task.step !== 'merged' || !merge) return { refusal: noUndoRecord(task) }
  const sent = state.sent.find(({ taskIds }) => taskIds.includes(taskId))
  if (sent) return { refusal: t('orchestrator.undo.refused.sent', { title, number: sent.number }) }
  // A task started after the merge was built on it, so taking the merge out would break it.
  const dependent = state.tasks.find(
    (one) => one.dependsOn.includes(taskId) && (one.molyTaskId !== null || one.step === 'merged')
  )
  if (dependent)
    return {
      refusal: t('orchestrator.undo.refused.builtOn', { title, dependent: dependent.title })
    }
  const { target, branch } = merge
  // The ready-to-send branch is never checked out, so the project folder has no say in its undo.
  const folder =
    target === READY_BRANCH ? null : folderRefusal(facts, target, 'orchestrator.undo.refused')
  if (folder) return { refusal: folder }
  if (!facts.inMain) return { refusal: t('orchestrator.undo.refused.notInMain', { title, target }) }
  if (facts.branchTip !== null && facts.branchTip !== merge.tip)
    return { refusal: t('orchestrator.undo.refused.branchTaken', { branch }) }
  return { step: facts.targetTip === merge.commit ? 'restore' : 'revert' }
}
