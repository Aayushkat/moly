import type { PullRequest } from '../pull-requests'
import type { CheckPhase, OrchestratorTask, PullFix, TaskPull } from './state'

// Right after a push GitHub may still show the commit before it and not have queued its checks yet,
// so for this long neither is taken as the pull request's state.
export const AFTER_PUSH_MS = 2 * 60_000

// At work on its pull request in this phase; a task held for the author is left alone.
export function onPull(
  task: OrchestratorTask,
  phase: Extract<CheckPhase, 'pull' | 'tests'>
): boolean {
  return (
    task.pull !== undefined &&
    task.step === 'checking' &&
    task.status === 'running' &&
    task.check?.phase === phase
  )
}

export const waitsOnPull = (task: OrchestratorTask): boolean => onPull(task, 'pull')

export type PullNext =
  | { kind: 'wait' }
  | { kind: 'fix'; fixes: PullFix[]; remarks: number }
  | { kind: 'merge' }
  | { kind: 'review' }
  // Someone other than Moly pushed to its branch, so what GitHub checks is not what Moly tested.
  | { kind: 'pushed' }
  // No longer among the open pull requests: merged or closed on GitHub.
  | { kind: 'gone' }

// What a task's pull request needs next, from the last read of the repository's open pull
// requests. Checks still running are waited for, so the builder gets every failure in one round;
// a conflict cannot wait, as GitHub runs no checks on a pull request that conflicts.
export function pullNext(
  pull: Pick<TaskPull, 'head' | 'pushedAt' | 'remarks'>,
  found: PullRequest | undefined,
  now: Date
): PullNext {
  if (!found) return { kind: 'gone' }
  const settled = now.getTime() - Date.parse(pull.pushedAt) >= AFTER_PUSH_MS
  if (found.head !== pull.head) return settled ? { kind: 'pushed' } : { kind: 'wait' }
  if (!found.conflict && found.checks.state === 'running') return { kind: 'wait' }
  const fixes: PullFix[] = []
  if (found.conflict) fixes.push('conflict')
  if (found.checks.state === 'failing') fixes.push('checks')
  if (found.unresolved > pull.remarks) fixes.push('remarks')
  if (fixes.length > 0) return { kind: 'fix', fixes, remarks: found.unresolved }
  if (found.checks.state === 'none' && !settled) return { kind: 'wait' }
  if (found.review === 'required' || found.review === 'changes-requested') return { kind: 'review' }
  return { kind: 'merge' }
}
