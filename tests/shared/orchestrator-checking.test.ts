import { describe, expect, it } from 'vitest'
import {
  checkingNext,
  checksProgress,
  nextRound,
  outOfRounds,
  retestAfterMerge
} from '../../src/shared/orchestrator/checking'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import { newOrchestrator, type OrchestratorEvent } from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-16T09:00:00.000Z'

describe('rounds', () => {
  it('runs out after three failed rounds plus the ones the author gave', () => {
    expect(outOfRounds({ phase: 'tests', failedRounds: 2, extraRounds: 0 })).toBe(false)
    expect(outOfRounds({ phase: 'tests', failedRounds: 3, extraRounds: 0 })).toBe(true)
    expect(outOfRounds({ phase: 'fixing', failedRounds: 3, extraRounds: 1 })).toBe(false)
  })
})

describe('nextRound', () => {
  const base = {
    setting: 'changes' as const,
    covered: 'abc',
    canRecheck: true,
    fixed: true,
    rechecked: false
  }
  it('runs the tests when nothing was fixed, whatever the setting', () => {
    expect(nextRound({ ...base, fixed: false })).toEqual({ kind: 'tests' })
  })
  it('re-checks the changes since the covered commit, or the whole task on Full', () => {
    expect(nextRound(base)).toEqual({ kind: 'changes', commit: 'abc' })
    expect(nextRound({ ...base, setting: 'full' })).toEqual({ kind: 'full' })
  })
  it('runs the tests after the fixes on Off', () => {
    expect(nextRound({ ...base, setting: 'off' })).toEqual({ kind: 'tests' })
  })
  it('checks in full when no commit was recorded or the flow cannot re-check', () => {
    expect(nextRound({ ...base, covered: undefined })).toEqual({ kind: 'full' })
    expect(nextRound({ ...base, canRecheck: false })).toEqual({ kind: 'full' })
  })
  it('never chains: the round after fixes is the only one', () => {
    for (const setting of ['changes', 'full'] as const)
      expect(nextRound({ ...base, setting, rechecked: true })).toEqual({ kind: 'tests' })
  })
})

describe('checksProgress', () => {
  it('is open while a work item is built or checked, stuck once one is, and done otherwise', () => {
    expect(checksProgress([])).toBe('done')
    expect(checksProgress([{ state: 'done' }, { state: 'checking' }])).toBe('open')
    expect(checksProgress([{ state: 'building' }])).toBe('open')
    expect(checksProgress([{ state: 'checking' }, { state: 'stuck' }])).toBe('stuck')
  })
})

describe('checkingNext', () => {
  const next = (patch: Partial<Parameters<typeof checkingNext>[0]>): string =>
    checkingNext({
      phase: 'checks',
      fixingTests: false,
      trigger: 'builder',
      checks: 'done',
      unattended: false,
      builderBusy: false,
      ...patch
    })

  it('starts the checks the builder left open, and waits for checkers to report', () => {
    expect(next({ checks: 'open' })).toBe('start-checks')
    expect(next({ checks: 'open', trigger: 'checker' })).toBe('wait')
    expect(next({ checks: 'open', trigger: 'resume' })).toBe('start-checks')
    expect(next({ checks: 'open', trigger: 'restart' })).toBe('start-checks')
  })

  it('makes a task stuck when a check is left with no checker on it', () => {
    expect(next({ checks: 'open', trigger: 'checker', unattended: true })).toBe('stuck')
    expect(next({ checks: 'open', unattended: true })).toBe('start-checks')
    expect(next({ checks: 'open', trigger: 'resume', unattended: true })).toBe('start-checks')
  })

  it('runs the tests once the checks are done and the builder is not busy', () => {
    expect(next({ trigger: 'checker' })).toBe('run-tests')
    expect(next({ trigger: 'checker', builderBusy: true })).toBe('wait')
  })

  it('makes a task stuck when its checks got stuck, and checks them again when it carries on', () => {
    expect(next({ checks: 'stuck' })).toBe('stuck')
    expect(next({ checks: 'stuck', trigger: 'resume' })).toBe('start-checks')
    expect(next({ checks: 'stuck', trigger: 'restart' })).toBe('stuck')
  })

  it('moves a fixing task on only at its builder’s turn end', () => {
    expect(next({ phase: 'fixing', trigger: 'checker' })).toBe('wait')
    expect(next({ phase: 'fixing' })).toBe('run-tests')
    expect(next({ phase: 'fixing', checks: 'open' })).toBe('start-checks')
  })

  it('sends a fix of failed tests to the tests alone, even with work open for it', () => {
    const testFix = { phase: 'fixing', fixingTests: true } as const
    expect(next({ ...testFix, checks: 'open' })).toBe('retest-fix')
    expect(next({ ...testFix, checks: 'stuck' })).toBe('retest-fix')
    expect(next({ ...testFix, checks: 'open', builderBusy: true })).toBe('wait')
    expect(next({ ...testFix, checks: 'open', trigger: 'checker' })).toBe('wait')
  })

  it('leaves running tests alone and runs them again after a restart', () => {
    expect(next({ phase: 'tests' })).toBe('wait')
    expect(next({ phase: 'tests', trigger: 'checker' })).toBe('wait')
    expect(next({ phase: 'tests', trigger: 'resume' })).toBe('run-tests')
  })

  it('leaves a pull request waiting for GitHub to its next read, whatever turn ends', () => {
    expect(next({ phase: 'pull' })).toBe('wait')
    expect(next({ phase: 'pull', checks: 'open' })).toBe('wait')
    expect(next({ phase: 'pull', checks: 'stuck', trigger: 'checker' })).toBe('wait')
    expect(next({ phase: 'pull', trigger: 'resume' })).toBe('wait')
  })
})

describe('retestAfterMerge', () => {
  it('names the started ready tasks that depend on the task that merged', () => {
    const events: OrchestratorEvent[] = [
      {
        type: 'goal-added',
        at,
        goal: { id: 'g', text: 'g', source: { kind: 'words' }, urgent: false }
      },
      {
        type: 'tasks-planned',
        at,
        goalId: 'g',
        tasks: [
          { id: 'a', title: 'a', dependsOn: [], ...TASK_PLAN },
          { id: 'b', title: 'b', dependsOn: ['a'], ...TASK_PLAN },
          { id: 'c', title: 'c', dependsOn: ['a'], ...TASK_PLAN },
          { id: 'd', title: 'd', dependsOn: ['a'], ...TASK_PLAN },
          { id: 'e', title: 'e', dependsOn: [], ...TASK_PLAN }
        ]
      },
      ...['a', 'b', 'c', 'e'].map((taskId): OrchestratorEvent => ({
        type: 'task-started',
        at,
        taskId,
        molyTaskId: `m-${taskId}`
      })),
      ...['b', 'e'].map((taskId): OrchestratorEvent => ({
        type: 'task-step-reached',
        at,
        taskId,
        step: 'ready'
      })),
      { type: 'task-step-reached', at, taskId: 'a', step: 'merged' }
    ]
    const state = events.reduce(reduceOrchestrator, newOrchestrator('p', []))
    expect(retestAfterMerge(state, 'a').map(({ id }) => id)).toEqual(['b'])
    const aside = reduceOrchestrator(state, { type: 'task-put-aside', at, taskId: 'b' })
    expect(retestAfterMerge(aside, 'a')).toEqual([])
  })
})
