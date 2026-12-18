import { t } from '../../renderer/src/strings/t'
import { unblockedReady, waitsForAccept } from './merging'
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

// The task testing again after it took in its target at the head of the queue; while it does, no
// other task merges, or its green result would no longer hold.
export function mergeRetesting(state: OrchestratorState): OrchestratorTask | undefined {
  return state.tasks.find((task) => retestsForMerge(task) && task.status === 'running')
}

// Took in its target at the head of the queue and has not passed or failed its tests since.
export function retestsForMerge(task: OrchestratorTask): boolean {
  return task.check?.mergeRetest !== undefined
}

// The ready tasks the autopilot merges, in the order they reach main, one at a time: urgent goals
// first, then goal order, then when each became ready. The author's Accept merges out of this order.
export function mergeQueue(state: OrchestratorState): OrchestratorTask[] {
  const goalOrder = byGoal(state)
  return unblockedReady(state)
    .filter((task) => !waitsForAccept(state, task))
    .sort((a, b) => goalOrder(a, b) || (a.readyAt ?? '').localeCompare(b.readyAt ?? ''))
}
