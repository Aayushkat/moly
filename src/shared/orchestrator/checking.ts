import type { WorkItem } from '../types'
import type {
  CheckPhase,
  RecheckAfterFixes,
  OrchestratorState,
  OrchestratorTask,
  TaskCheck
} from './state'

export const MAX_FAILED_ROUNDS = 3

export function newCheck(phase: CheckPhase): TaskCheck {
  return { phase, failedRounds: 0, extraRounds: 0 }
}

export function outOfRounds({ failedRounds, extraRounds }: TaskCheck): boolean {
  return failedRounds >= MAX_FAILED_ROUNDS + extraRounds
}

export type CheckRound = { kind: 'tests' } | { kind: 'full' } | { kind: 'changes'; commit: string }

// What follows a round of checks whose remarks the builder fixed. Without fixes, or once the round
// after fixes has been opened (it never chains), the tests run. A round whose commit was never
// recorded is checked in full; otherwise the setting decides, and a flow that cannot re-check
// falls back to full.
export function nextRound({
  setting,
  covered,
  canRecheck,
  fixed,
  rechecked
}: {
  setting: RecheckAfterFixes
  covered?: string
  canRecheck: boolean
  fixed: boolean
  rechecked: boolean
}): CheckRound {
  if (!fixed || rechecked || setting === 'off') return { kind: 'tests' }
  if (setting === 'changes' && covered && canRecheck) return { kind: 'changes', commit: covered }
  return { kind: 'full' }
}

// Ready tasks that depend on a task that just merged: they take main in and run their tests again.
export function retestAfterMerge(state: OrchestratorState, mergedId: string): OrchestratorTask[] {
  return state.tasks.filter(
    (task) =>
      task.step === 'ready' &&
      task.status !== 'put-aside' &&
      task.molyTaskId !== null &&
      task.dependsOn.includes(mergedId)
  )
}

type ChecksProgress = 'open' | 'stuck' | 'done'

export function checksProgress(items: readonly Pick<WorkItem, 'state'>[]): ChecksProgress {
  if (items.some(({ state }) => state === 'stuck')) return 'stuck'
  return items.some(({ state }) => state === 'building' || state === 'checking') ? 'open' : 'done'
}

// What woke a checking task: a turn end of its builder or of one of its checkers, the author carrying
// it on, or a restart that found nothing at work on it.
export type CheckingTrigger = 'builder' | 'checker' | 'resume' | 'restart'
// retest-fix: the tests run again on a fix of failed tests, and what the builder opened for it closes.
type CheckingNext = 'wait' | 'start-checks' | 'run-tests' | 'retest-fix' | 'stuck'

// Checks that stay open wait for their checkers and the builder's fixes; the tests run once the
// checks are done and the builder is not busy. While the builder fixes a failed round only its own
// turn end moves the task on, a running test round only a restart starts again, and a pull request
// waiting for GitHub only the next read of it. A fix of failed tests goes to the tests alone, even
// when the builder opened work for it. A check no checker is on once a checker's turn ended (it gave
// up, or never started) would never come in, so the task is stuck.
export function checkingNext({
  phase,
  fixingTests,
  trigger,
  checks,
  unattended,
  builderBusy
}: {
  phase: CheckPhase
  fixingTests: boolean
  trigger: CheckingTrigger
  checks: ChecksProgress
  unattended: boolean
  builderBusy: boolean
}): CheckingNext {
  const carriedOn = trigger === 'resume' || trigger === 'restart'
  if (phase === 'tests') return carriedOn ? 'run-tests' : 'wait'
  if (phase === 'pull') return 'wait'
  if (phase === 'fixing' && trigger === 'checker') return 'wait'
  if (phase === 'fixing' && fixingTests) return builderBusy ? 'wait' : 'retest-fix'
  // Only the author reopens stuck checks; a restart would reset the reminders and hide them.
  if (checks === 'stuck') return trigger === 'resume' ? 'start-checks' : 'stuck'
  if (checks === 'open') {
    if (trigger !== 'checker') return 'start-checks'
    return unattended ? 'stuck' : 'wait'
  }
  return builderBusy ? 'wait' : 'run-tests'
}
