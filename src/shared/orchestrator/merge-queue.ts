import { t } from '../../renderer/src/strings/t'
import { batchPlace } from './merge-batch'
import { retestsForMerge, unblockedReady, waitsForAccept } from './merging'
import { byGoal } from './queue'
import type { OrchestratorState, OrchestratorTask } from './state'

// A task whose merge failed this many times since it was planned, last merged or the author last
// retried it waits for the author.
export const MAX_MERGE_ATTEMPTS = 3

export function outOfMergeTries(attempts: OrchestratorTask['mergeAttempts']): boolean {
  return (attempts?.count ?? 0) >= MAX_MERGE_ATTEMPTS
}

// Why a task out of merge tries waits for the author; null for any other task.
export function mergeStuckReason(task: OrchestratorTask, say = t): string | null {
  const attempts = task.mergeAttempts
  if (task.status !== 'stuck' || !attempts || !outOfMergeTries(attempts)) return null
  return say('orchestrator.mergeFailure.outOfTries', {
    count: attempts.count,
    lastFailure: say(`orchestrator.mergeFailure.${attempts.failure}`, { target: attempts.target })
  })
}

// The tasks testing before they merge: the merge batch under test that has not landed, or the one
// task testing again after it took in its target at the head of the queue.
export function mergeTesting(state: OrchestratorState): OrchestratorTask[] {
  const { mergeBatch } = state
  if (mergeBatch)
    return state.tasks.filter(
      ({ id, step }) => mergeBatch.taskIds.includes(id) && step !== 'merged'
    )
  const retesting = state.tasks.find((task) => retestsForMerge(task) && task.status === 'running')
  return retesting ? [retesting] : []
}

// No other task merges while tests run on a result that another merge would make stale, nor
// between a batch's tasks landing and the batch being recorded as landed.
export function mergeInFlight(state: OrchestratorState): boolean {
  return state.mergeBatch !== undefined || mergeTesting(state).length > 0
}

// A task's 1-based place in the merge queue as the board shows it, where the tasks testing before
// they merge head the queue; null for a task not in it.
export function mergeQueuePlace(state: OrchestratorState, task: OrchestratorTask): number | null {
  const queue = [...mergeTesting(state), ...mergeQueue(state)]
  const index = queue.findIndex(({ id }) => id === task.id)
  return index < 0 ? null : index + 1
}

// How many others a task of the merge batch under test is tested with, the tasks already landed
// not counted, as in its place in the queue; null for any task not in a batch of two or more. A
// half waiting after a split is not under test and has none.
export function testedTogetherWith(
  state: OrchestratorState,
  task: OrchestratorTask
): number | null {
  const testing = mergeTesting(state)
  return testing.length > 1 && testing.some(({ id }) => id === task.id) ? testing.length - 1 : null
}

function retestPassedFirst(a: OrchestratorTask, b: OrchestratorTask): number {
  return Number(b.retestPassed === true) - Number(a.retestPassed === true)
}

// The ready tasks the autopilot merges, in the order they reach main: the halves a failed batch
// still has to test first, then a task that just passed its tests on the target, so its green
// result is not thrown away, then urgent goals, goal order, and when each became ready. The batch
// under test is not in it. The author's Accept merges out of this order.
export function mergeQueue(state: OrchestratorState): OrchestratorTask[] {
  const goalOrder = byGoal(state)
  const testing = new Set(mergeTesting(state).map(({ id }) => id))
  return unblockedReady(state)
    .filter((task) => !waitsForAccept(state, task) && !testing.has(task.id))
    .sort(
      (a, b) =>
        batchPlace(state, a.id) - batchPlace(state, b.id) ||
        retestPassedFirst(a, b) ||
        goalOrder(a, b) ||
        (a.readyAt ?? '').localeCompare(b.readyAt ?? '')
    )
}
