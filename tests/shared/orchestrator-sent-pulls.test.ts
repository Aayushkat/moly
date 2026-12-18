import { describe, expect, it } from 'vitest'
import { landedAt } from '../../src/shared/orchestrator/landing'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import { onReadyBranch, readyToSend } from '../../src/shared/orchestrator/sending'
import { blamedTask, mergeRefusal, sentNext } from '../../src/shared/orchestrator/sent-pulls'
import {
  newOrchestrator,
  type OrchestratorState,
  type OrchestratorTask
} from '../../src/shared/orchestrator/state'
import { t } from '../../src/renderer/src/strings/t'
import { pullOf, sentOf } from '../fixtures/pull-request'

const at = '2026-11-16T10:00:00.000Z'
const later = new Date('2026-11-16T10:30:00.000Z')
const head = 'b'.repeat(40)
const found = (patch: Parameters<typeof pullOf>[0] = {}): ReturnType<typeof pullOf> =>
  pullOf({ number: 7, head, ...patch })

describe('which task a failure goes to', () => {
  const tasks = [
    { id: 'chat', files: ['src/chat.ts', 'tests/chat.test.ts'] },
    { id: 'limits', files: ['src/limits.ts'] }
  ]

  it('goes to the only task of a pull request, whatever it needs', () => {
    expect(blamedTask([tasks[1]], ['conflict', 'remarks'], '')).toBe('limits')
  })

  it('goes to the one task whose changed files the failed checks name', () => {
    const log = 'FAIL tests/chat.test.ts > sends a message\nError at src/chat.ts:12:4'
    expect(blamedTask(tasks, ['checks'], log)).toBe('chat')
  })

  it('cannot be traced when the checks name several tasks or none', () => {
    expect(blamedTask(tasks, ['checks'], 'src/chat.ts and src/limits.ts both fail')).toBeNull()
    expect(blamedTask(tasks, ['checks'], 'Lint failed')).toBeNull()
  })

  it('finds a changed file at the end of an absolute path, not as the start of a longer one', () => {
    const log = 'Error at /home/runner/work/shop/shop/src/limits.ts:3:1'
    expect(blamedTask(tasks, ['checks'], log)).toBe('limits')
    expect(blamedTask(tasks, ['checks'], 'FAIL src/limits.ts.bak')).toBeNull()
  })

  it('cannot trace a conflict or remarks among several tasks', () => {
    expect(blamedTask(tasks, ['checks', 'conflict'], 'src/chat.ts')).toBeNull()
    expect(blamedTask(tasks, ['remarks'], 'src/chat.ts')).toBeNull()
  })
})

describe('what a sent pull request needs next', () => {
  it('tells once that the checks passed, and never merges on its own', () => {
    expect(sentNext(sentOf(), found(), later)).toEqual({ kind: 'passed' })
    expect(sentNext(sentOf({ passed: true }), found(), later)).toEqual({ kind: 'wait' })
  })

  it('waits for running checks, and sends failed ones to be fixed', () => {
    expect(sentNext(sentOf(), found({ checks: { state: 'running', failed: 0 } }), later)).toEqual({
      kind: 'wait'
    })
    expect(sentNext(sentOf(), found({ checks: { state: 'failing', failed: 1 } }), later)).toEqual({
      kind: 'fix',
      fixes: ['checks'],
      remarks: 0
    })
  })

  it('waits while a builder fixes it, or while it waits for the author', () => {
    const failing = found({ checks: { state: 'failing', failed: 1 } })
    const fix = { taskId: 'a', molyTaskId: 'm', from: head }
    expect(sentNext(sentOf({ fix }), failing, later)).toEqual({ kind: 'wait' })
    expect(sentNext(sentOf({ stop: { reason: 'unclear' } }), failing, later)).toEqual({
      kind: 'wait'
    })
  })

  it('follows a commit someone else pushed, also while it waits for the author', () => {
    const pushed = found({ head: 'c'.repeat(40) })
    expect(sentNext(sentOf({ stop: { reason: 'rounds' } }), pushed, later)).toEqual({
      kind: 'pushed',
      head: 'c'.repeat(40)
    })
  })

  it('is gone once no longer open', () => {
    expect(sentNext(sentOf(), undefined, later)).toEqual({ kind: 'gone' })
  })
})

describe('merging a sent pull request', () => {
  it('merges only once its checks passed on the commit Moly follows', () => {
    expect(mergeRefusal(sentOf(), found(), later)).toBeNull()
    expect(mergeRefusal(sentOf(), found({ checks: { state: 'running', failed: 0 } }), later)).toBe(
      t('orchestrator.sentPull.refused.wait', { number: 7 })
    )
    expect(mergeRefusal(sentOf(), found({ checks: { state: 'failing', failed: 2 } }), later)).toBe(
      t('orchestrator.sentPull.refused.needsFixes', {
        number: 7,
        problems: t('orchestrator.line.pullProblem.checks')
      })
    )
  })

  it('refuses while a fix is made, once merged, and for one sent before Moly followed them', () => {
    const fix = { taskId: 'a', molyTaskId: 'm', from: head }
    expect(mergeRefusal(sentOf({ fix }), found(), later)).toBe(
      t('orchestrator.sentPull.refused.fixing', { number: 7 })
    )
    expect(mergeRefusal(sentOf({ merged: true }), found(), later)).toBe(
      t('orchestrator.sentPull.refused.merged', { number: 7 })
    )
    expect(mergeRefusal(sentOf({ head: '' }), found(), later)).toBe(
      t('orchestrator.sentPull.refused.notFollowed', { number: 7 })
    )
  })
})

describe('a sent pull request in the orchestrator', () => {
  function readyTask(id: string): OrchestratorTask {
    return {
      id,
      goalId: 'g',
      title: `Task ${id}`,
      outcome: 'o',
      approach: 'a',
      risks: [],
      complexity: 3,
      builder: { agent: 'codex', model: 'gpt', effort: 'medium' },
      dependsOn: [],
      molyTaskId: null,
      step: 'merged',
      status: 'running',
      waitsUntil: null,
      merge: {
        branch: id,
        target: 'ready-to-send',
        before: 'before',
        commit: `merge-${id}`,
        tip: `tip-${id}`,
        by: 'author'
      }
    }
  }
  function sent(): OrchestratorState {
    const state = { ...newOrchestrator('p', []), tasks: [readyTask('a'), readyTask('b')] }
    return reduceOrchestrator(state, { type: 'group-sent', group: sentOf(), at })
  }

  it('puts its tasks on GitHub and in the project once merged there', () => {
    const merged = reduceOrchestrator(sent(), {
      type: 'group-merged',
      number: 7,
      inProject: true,
      at
    })
    expect(landedAt(merged.tasks[0])).toBe('pull')
    expect(landedAt(merged.tasks[1])).toBe('ready')
    expect(readyToSend(merged).map(({ id }) => id)).toEqual(['b'])
  })

  it('keeps on the ready-to-send branch the tasks of a pull request GitHub has not merged yet', () => {
    const merged = reduceOrchestrator(sent(), {
      type: 'group-merged',
      number: 7,
      inProject: true,
      at
    })
    const other = reduceOrchestrator(sent(), {
      type: 'group-sent',
      group: sentOf({ number: 8, taskIds: ['b'] }),
      at
    })
    expect(onReadyBranch(merged).map(({ id }) => id)).toEqual(['b'])
    expect(onReadyBranch(other).map(({ id }) => id)).toEqual(['a', 'b'])
  })

  it('lets its tasks be sent again once closed on GitHub', () => {
    const closed = reduceOrchestrator(sent(), {
      type: 'group-stopped',
      number: 7,
      reason: 'closed',
      at
    })
    expect(closed.sent).toEqual([])
    expect(readyToSend(closed).map(({ id }) => id)).toEqual(['a', 'b'])
  })

  it('waits for the author when a failure cannot be traced to one task', () => {
    const failed = reduceOrchestrator(sent(), {
      type: 'group-failed',
      number: 7,
      fixes: ['checks'],
      remarks: 0,
      forTask: null,
      at
    })
    expect(failed.sent[0]).toMatchObject({ failedRounds: 0, stop: { reason: 'unclear' } })
  })
})
