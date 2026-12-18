import { t } from '../../renderer/src/strings/t'
import { byId } from '../by-id'
import { READY_BRANCH } from './landing'
import { decidedByTimer } from './questions'
import { byGoal, doneForDependents } from './queue'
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

// Accept and Undo this merge both need the project folder clean and on the branch the merge is in.
export function folderRefusal(
  folder: { current: string | null; mainDirty: boolean },
  target: string,
  refused:
    | 'orchestrator.acceptRefused'
    | 'orchestrator.undo.refused'
    | 'localMerge.refused'
    | 'localMerge.undo.refused'
): string | null {
  if (folder.mainDirty) return t(`${refused}.mainDirty`)
  if (folder.current === null) return t(`${refused}.detached`, { target })
  if (folder.current !== target)
    return t(`${refused}.notOnTarget`, { current: folder.current, target })
  return null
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
// tests checked it, the clock decided one of its questions while nobody answered, or it has
// nothing to merge and waits for the author to close it.
export function waitsForAccept(state: OrchestratorState, task: OrchestratorTask): boolean {
  return (
    task.step === 'ready' &&
    (!mergesOnItsOwn(state.settings) ||
      task.untested === true ||
      task.noChangeFound !== undefined ||
      decidedByTimer(state, task.id))
  )
}

// Ready tasks free to merge whose dependencies are all done for them, best first, whether or not
// they wait for the author's Accept. One found with nothing to merge is left for the author to close.
export function unblockedReady(state: OrchestratorState): OrchestratorTask[] {
  const done = doneForDependents(state)
  return state.tasks
    .filter(
      (task) =>
        mergeable(task) &&
        task.noChangeFound === undefined &&
        task.dependsOn.every((id) => done.has(id))
    )
    .sort(byGoal(state))
}

const MERGE_HOLD_MS = 45 * 60_000

// The task whose merge conflicted and so merges next, while its mark lasts and it can still merge
// on its own.
export function mergeHold(state: OrchestratorState, now: string): OrchestratorTask | null {
  const holder = state.tasks.find(({ mergesNextSince }) => mergesNextSince !== undefined)
  if (holder?.mergesNextSince === undefined || waitsForAccept(state, holder)) return null
  return Date.parse(now) < holdEnd(holder.mergesNextSince) ? holder : null
}

// When the hold standing now lapses, so the waiting tasks merge then; null without one.
export function mergeHoldEnd(state: OrchestratorState, now: string): number | null {
  const since = mergeHold(state, now)?.mergesNextSince
  return since === undefined ? null : holdEnd(since)
}

function holdEnd(since: string): number {
  return Date.parse(since) + MERGE_HOLD_MS
}

export interface MergesNow {
  // Best first.
  merge: OrchestratorTask[]
  // The tasks that would merge but wait for the task that merges next.
  held: { holder: OrchestratorTask; tasks: OrchestratorTask[] } | null
}

// What merges on its own now; while a task merges next, only it and the tasks it depends on.
export function readyToMerge(state: OrchestratorState, now: string): MergesNow {
  const free = unblockedReady(state).filter((task) => !waitsForAccept(state, task))
  const holder = mergeHold(state, now)
  if (holder === null) return { merge: free, held: null }
  const first = withDependencies(state, holder.id)
  return {
    merge: free.filter(({ id }) => first.has(id)),
    held: { holder, tasks: free.filter(({ id }) => !first.has(id)) }
  }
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
