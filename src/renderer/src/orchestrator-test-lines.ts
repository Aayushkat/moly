import type { OrchestratorEvent } from '../../shared/orchestrator/state'
import { t } from './strings/t'

export interface TestRounds {
  // Rounds of the project's tests that failed in this check.
  failed: number
  phase: 'running' | 'fixing' | 'failed' | 'passed'
}

// The state of a task's tests after an event, from the state before it; null when the task has none
// to tell of, and 'none' when the line it had says tests that never ran to an end and is left out.
// Each event leaves one state, so a task's tests are one line that changes.
export function afterTestEvent(
  before: TestRounds | null,
  event: OrchestratorEvent
): TestRounds | 'none' | null {
  switch (event.type) {
    case 'task-started':
    case 'task-updated-from-main':
      return null
    case 'task-step-reached':
      if (event.step === 'checking') return null
      if (event.step === 'ready' && event.untested) return 'none'
      return before && { ...before, phase: 'passed' }
    case 'task-pull-pushed':
      return before && { ...before, phase: 'passed' }
    case 'task-updated-for-merge':
      return { failed: 0, phase: 'running' }
    case 'task-checking':
      if (event.phase !== 'tests') return before
      return before?.phase === 'passed' || !before
        ? { failed: 0, phase: 'running' }
        : { ...before, phase: 'running' }
    case 'task-round-failed':
      return before && { failed: before.failed + 1, phase: event.stuck ? 'failed' : 'fixing' }
    case 'task-stuck':
      if (!before || before.phase === 'failed' || before.phase === 'passed') return before
      return before.phase === 'fixing' ? { ...before, phase: 'failed' } : 'none'
    case 'task-retried':
      return before?.phase === 'failed' ? { failed: 0, phase: 'running' } : before
    default:
      return before
  }
}

export function testLineText(title: string, { failed, phase }: TestRounds): string {
  switch (phase) {
    case 'running':
      return t('orchestrator.line.tests.running', { title, round: failed + 1 })
    case 'fixing':
      return t('orchestrator.line.tests.fixing', { title, round: failed })
    case 'failed':
      return t('orchestrator.line.tests.failed', { title, round: failed })
    case 'passed':
      return failed === 0
        ? t('orchestrator.line.tests.passed', { title })
        : t('orchestrator.line.tests.passedInRound', { title, round: failed + 1 })
  }
}
