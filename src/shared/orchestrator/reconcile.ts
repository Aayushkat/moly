import { isLiveSession } from '../sessions'
import type { AppState } from '../types'
import type { OrchestratorEvent, OrchestratorState, StallRemedy } from './state'

// What is true of a task's worktree, branch and builder, read from outside the orchestrator.
export interface TaskReality {
  worktree: boolean
  branch: boolean
  // Ready with its worktree gone, and its branch has nothing to merge.
  unchanged: boolean
  inMain: boolean
  builderAlive: boolean
  // A checker session of the task is still at work.
  checkersAlive: boolean
}

export type Remedy = Exclude<StallRemedy, 'remind-remarks' | 'ask-why'>

export interface Correction {
  taskId: string
  event: OrchestratorEvent
  remedy: Remedy | null
}

// The orchestrator follows reality and never redoes a finished step. Tasks missing from the
// snapshot are left alone, as is a task put aside: it goes on from where it stopped when resumed.
export function reconcileTasks(
  state: OrchestratorState,
  reality: ReadonlyMap<string, TaskReality>,
  at: string
): Correction[] {
  const corrections: Correction[] = []
  for (const task of state.tasks) {
    const found = reality.get(task.id)
    if (!found || task.step === 'merged') continue
    const taskId = task.id
    if (found.inMain)
      corrections.push({ taskId, event: { type: 'task-found-merged', at, taskId }, remedy: null })
    else if (task.status === 'stuck' || task.status === 'put-aside') continue
    // A task that needed no code change loses nothing with its worktree: its next close finishes it.
    else if (found.unchanged) continue
    else if (!found.worktree || !found.branch)
      corrections.push({
        taskId,
        event: {
          type: 'task-found-lost',
          at,
          taskId,
          missing: found.worktree ? 'branch' : 'worktree'
        },
        remedy: null
      })
    else if (task.status !== 'running') continue
    else if ((task.step === 'building' || task.check?.phase === 'fixing') && !found.builderAlive)
      corrections.push({
        taskId,
        event: { type: 'task-found-builder-stopped', at, taskId },
        remedy: 'continue-builder'
      })
    else if (task.check?.phase === 'checks' && !found.builderAlive && !found.checkersAlive)
      corrections.push({
        taskId,
        event: { type: 'task-found-checks-stopped', at, taskId },
        remedy: 'restart-checks'
      })
    else if (task.step === 'checking' && (task.check?.phase ?? 'tests') === 'tests')
      corrections.push({
        taskId,
        event: { type: 'task-found-tests-stopped', at, taskId },
        remedy: 'rerun-tests'
      })
  }
  return corrections
}

// A session held for the author after a quit is not alive: it waits for the orchestrator to resume it.
// One held on purpose (a question, a limit, a pause, a failed recovery) is left alone, so it counts as alive.
// A prompt queued on a session in error never started, so it does not keep the session alive.
export function builderIsAlive(
  state: Pick<AppState, 'sessions' | 'pendingPrompts'>,
  sessionId: string | undefined
): boolean {
  const session = state.sessions.find(({ id }) => id === sessionId)
  if (!session || !isLiveSession(session) || session.quitWork) return false
  return (
    session.continuationBlocked ||
    session.recoveryExhausted ||
    session.limitHit !== null ||
    Boolean(session.pausedUntil) ||
    session.status === 'running' ||
    session.status === 'queued' ||
    (session.status !== 'error' &&
      state.pendingPrompts.some(
        (prompt) => prompt.sessionId === session.id && prompt.status !== 'failed'
      ))
  )
}
