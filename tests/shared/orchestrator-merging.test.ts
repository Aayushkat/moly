import { describe, expect, it } from 'vitest'
import { sentOf } from '../fixtures/pull-request'
import {
  acceptOrder,
  unblockedReady,
  waitsForAccept,
  undoStep,
  type UndoFacts
} from '../../src/shared/orchestrator/merging'
import {
  MAX_MERGE_ATTEMPTS,
  mergeStuckReason,
  mergeQueue,
  mergeTesting,
  mergeQueuePlace
} from '../../src/shared/orchestrator/merge-queue'
import { doneForDependents, freeSlots } from '../../src/shared/orchestrator/queue'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import { t } from '../../src/renderer/src/strings/t'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState,
  type PlannedTask,
  type TaskMerge,
  type TaskPull
} from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-16T09:00:00.000Z'

const planned = (id: string, dependsOn: string[] = []): PlannedTask => ({
  id,
  title: `Task ${id}`,
  dependsOn,
  ...TASK_PLAN
})

const mergeOf = (taskId: string, by: TaskMerge['by'] = 'author'): TaskMerge => ({
  branch: `branch-${taskId}`,
  target: 'main',
  before: `before-${taskId}`,
  commit: `merge-${taskId}`,
  tip: `tip-${taskId}`,
  by
})

const started = (taskId: string): OrchestratorEvent => ({
  type: 'task-started',
  at,
  taskId,
  molyTaskId: `worktree-${taskId}`
})
const ready = (taskId: string, untested = false): OrchestratorEvent => ({
  type: 'task-step-reached',
  at,
  taskId,
  step: 'ready',
  ...(untested ? { untested: true as const } : {})
})
const merged = (taskId: string): OrchestratorEvent => ({
  type: 'task-step-reached',
  at,
  taskId,
  step: 'merged',
  merge: mergeOf(taskId)
})
const noChange = (taskId: string): OrchestratorEvent => ({
  type: 'task-step-reached',
  at,
  taskId,
  step: 'merged',
  noChange: true
})

// Goal g1 plans a, then b after a, then c after b; goal g2 plans d with nothing before it.
function orchestrator(...events: OrchestratorEvent[]): OrchestratorState {
  const base: OrchestratorEvent[] = [
    {
      type: 'goal-added',
      at,
      goal: { id: 'g1', text: 'g1', source: { kind: 'words' }, urgent: false }
    },
    {
      type: 'goal-added',
      at,
      goal: { id: 'g2', text: 'g2', source: { kind: 'words' }, urgent: false }
    },
    {
      type: 'tasks-planned',
      at,
      goalId: 'g1',
      tasks: [planned('a'), planned('b', ['a']), planned('c', ['b'])]
    },
    { type: 'tasks-planned', at, goalId: 'g2', tasks: [planned('d')] }
  ]
  return [...base, ...events].reduce(reduceOrchestrator, newOrchestrator('p', []))
}

const onItsOwn = (state: OrchestratorState): OrchestratorState =>
  reduceOrchestrator(state, {
    type: 'settings-changed',
    at,
    settings: { autopilot: 'full', mergeOnItsOwn: true }
  })

const ids = (tasks: { id: string }[]): string[] => tasks.map(({ id }) => id)

describe('acceptOrder', () => {
  it('merges a ready task alone when what it depends on is in main', () => {
    const state = orchestrator(started('a'), ready('a'), merged('a'), started('b'), ready('b'))
    expect(acceptOrder(state, 'b')).toEqual({ order: [expect.objectContaining({ id: 'b' })] })
  })

  it('merges the ready tasks it depends on first, in plan order', () => {
    const state = orchestrator(
      started('a'),
      ready('a', true),
      started('b'),
      ready('b'),
      started('c'),
      ready('c')
    )
    const accepted = acceptOrder(state, 'c')
    expect('order' in accepted && ids(accepted.order)).toEqual(['a', 'b', 'c'])
  })

  it('refuses while a task it depends on is not ready, and a task that is not ready', () => {
    const state = orchestrator(started('a'), started('b'), ready('b'))
    expect(acceptOrder(state, 'b')).toEqual({
      refusal: t('orchestrator.acceptRefused.waitsFor', { title: 'Task b', dependency: 'Task a' })
    })
    expect(acceptOrder(state, 'a')).toEqual({ refusal: t('orchestrator.acceptRefused.notReady') })
  })

  it('refuses a ready task that waits for the author', () => {
    const state = orchestrator(started('d'), ready('d'), {
      type: 'question-asked',
      at,
      question: { id: 'q', taskId: 'd', text: 'Which?', options: ['This'], suggested: 'This' }
    })
    expect(acceptOrder(state, 'd')).toEqual({ refusal: t('orchestrator.acceptRefused.notReady') })
  })
})

describe('unblockedReady', () => {
  it('takes ready tasks that wait for Accept, but only once their dependencies are done', () => {
    const state = orchestrator(started('a'), ready('a', true), started('b'), ready('b'))
    expect(ids(unblockedReady(state))).toEqual(['a'])
    expect(ids(unblockedReady(reduceOrchestrator(state, noChange('a'))))).toEqual(['b'])
  })
})

describe('mergeQueue', () => {
  it('merges nothing on its own unless Full autopilot has the switch on', () => {
    const state = orchestrator(started('d'), ready('d'))
    expect(mergeQueue(state)).toEqual([])
    const askMe = reduceOrchestrator(onItsOwn(state), {
      type: 'settings-changed',
      at,
      settings: { autopilot: 'ask-me' }
    })
    expect(mergeQueue(askMe)).toEqual([])
    expect(ids(mergeQueue(onItsOwn(state)))).toEqual(['d'])
  })

  it('takes tested, idle ready tasks whose dependencies are in main, urgent goals first', () => {
    const state = onItsOwn(
      orchestrator(
        started('a'),
        ready('a'),
        started('d'),
        ready('d'),
        { type: 'goal-urgency-set', at, goalId: 'g2', urgent: true },
        started('b'),
        ready('b')
      )
    )
    expect(ids(mergeQueue(state))).toEqual(['d', 'a'])
  })

  it('leaves out untested, stuck and unready tasks', () => {
    const state = onItsOwn(
      orchestrator(started('a'), ready('a', true), started('d'), ready('d'), {
        type: 'task-stuck',
        kind: 'other',
        at,
        taskId: 'd'
      })
    )
    expect(mergeQueue(state)).toEqual([])
  })

  it('queues a timer-answered task unless another Accept rule holds it', () => {
    const asked: OrchestratorEvent = {
      type: 'question-asked',
      at,
      question: {
        id: 'q',
        taskId: 'd',
        text: 'Which?',
        options: ['This', 'That'],
        suggested: 'This'
      }
    }
    const answer = (by: 'author' | 'timeout'): OrchestratorEvent => ({
      type: 'question-answered',
      at,
      questionId: 'q',
      answer: 'This',
      by
    })
    const decided = onItsOwn(orchestrator(started('d'), asked, answer('timeout'), ready('d')))
    expect(ids(mergeQueue(decided))).toEqual(['d'])
    expect(waitsForAccept(decided, decided.tasks[3])).toBe(false)
    decided.tasks[3].untested = true
    expect(mergeQueue(decided)).toEqual([])
    expect(waitsForAccept(decided, decided.tasks[3])).toBe(true)
    delete decided.tasks[3].untested
    decided.settings.mergeOnItsOwn = false
    expect(mergeQueue(decided)).toEqual([])
    expect('order' in acceptOrder(decided, 'd')).toBe(true)
    const answered = onItsOwn(orchestrator(started('d'), asked, answer('author'), ready('d')))
    expect(ids(mergeQueue(answered))).toEqual(['d'])
  })
})

describe('merge queue', () => {
  const minutesLater = (minutes: number): string =>
    new Date(Date.parse(at) + minutes * 60_000).toISOString()
  const readyAt = (taskId: string, minutes: number): OrchestratorEvent => ({
    ...ready(taskId),
    at: minutesLater(minutes)
  })
  const conflict = (taskId: string): OrchestratorEvent => ({
    type: 'task-merge-conflict',
    at,
    taskId,
    target: 'main'
  })

  it('orders tasks of one goal by when each became ready, after the urgent goal', () => {
    const state = onItsOwn(
      orchestrator(
        started('a'),
        started('d'),
        readyAt('d', 2),
        readyAt('a', 1),
        merged('a'),
        started('b'),
        readyAt('b', 3)
      )
    )
    expect(ids(mergeQueue(state))).toEqual(['b', 'd'])
    const urgent = reduceOrchestrator(state, {
      type: 'goal-urgency-set',
      at,
      goalId: 'g2',
      urgent: true
    })
    expect(mergeQueue(urgent)[0]?.id).toBe('d')
  })

  it('sends a task back to its builder on a conflict, keeping its place in the queue', () => {
    const state = onItsOwn(
      orchestrator(started('d'), readyAt('d', 1), started('a'), readyAt('a', 2), conflict('d'))
    )
    expect(state.tasks[3]).toMatchObject({
      step: 'checking',
      status: 'running',
      mergeAttempts: { count: 1, target: 'main' }
    })
    expect(ids(mergeQueue(state))).toEqual(['a'])
    expect(reduceOrchestrator(state, readyAt('d', 3)).tasks[3].readyAt).toBe(minutesLater(1))
  })

  it('stops a task for the author at its last try, and Try once more starts the count again', () => {
    const tries = Array.from({ length: MAX_MERGE_ATTEMPTS }, () => [conflict('d'), ready('d')])
    const state = onItsOwn(orchestrator(started('d'), ready('d'), ...tries.flat().slice(0, -1)))
    expect(state.tasks[3]).toMatchObject({
      step: 'ready',
      status: 'stuck',
      mergeAttempts: { count: MAX_MERGE_ATTEMPTS, target: 'main' },
      stop: { kind: 'other', at }
    })
    expect(mergeStuckReason(state.tasks[3])).toBe(
      t('orchestrator.mergeFailure.outOfTries', {
        count: MAX_MERGE_ATTEMPTS,
        lastFailure: t('orchestrator.mergeFailure.conflict', { target: 'main' })
      })
    )
    expect(mergeQueue(state)).toEqual([])
    const retried = reduceOrchestrator(state, { type: 'task-retried', at, taskId: 'd' })
    expect(retried.tasks[3].mergeAttempts).toBeUndefined()
    expect(mergeQueue(retried)[0]?.id).toBe('d')
  })

  it('tests again after taking main in without a build slot, and no other task merges meanwhile', () => {
    const updated: OrchestratorEvent = {
      type: 'task-updated-for-merge',
      at,
      taskId: 'd',
      target: 'main'
    }
    const state = onItsOwn(
      orchestrator(
        { type: 'settings-changed', at, settings: { tasksAtOnce: 1 } },
        started('d'),
        readyAt('d', 1),
        started('a'),
        readyAt('a', 2),
        updated
      )
    )
    expect(state.tasks[3]).toMatchObject({
      step: 'checking',
      status: 'running',
      readyAt: minutesLater(1),
      check: { phase: 'tests', mergeRetest: { target: 'main' } }
    })
    expect(freeSlots(state, 3)).toBe(1)
    expect(ids(mergeTesting(state))).toEqual(['d'])
  })

  it('merges a task that just passed its tests on main ahead of an urgent goal, until it leaves ready', () => {
    const updated: OrchestratorEvent = {
      type: 'task-updated-for-merge',
      at,
      taskId: 'a',
      target: 'main'
    }
    const state = onItsOwn(
      orchestrator(
        started('d'),
        readyAt('d', 1),
        { type: 'goal-urgency-set', at, goalId: 'g2', urgent: true },
        started('a'),
        readyAt('a', 2),
        updated,
        readyAt('a', 3)
      )
    )
    expect(state.tasks[0]).toMatchObject({ step: 'ready', retestPassed: true })
    expect(ids(mergeQueue(state))).toEqual(['a', 'd'])
    const putAside = reduceOrchestrator(state, { type: 'task-put-aside', at, taskId: 'a' })
    expect(putAside.tasks[0].retestPassed).toBeUndefined()
    const otherMerged = reduceOrchestrator(state, merged('d'))
    expect(otherMerged.tasks[0].retestPassed).toBeUndefined()
    const sentBack = reduceOrchestrator(state, conflict('a'))
    expect(sentBack.tasks[0].retestPassed).toBeUndefined()
    expect(ids(mergeQueue(reduceOrchestrator(sentBack, readyAt('a', 4))))).toEqual(['d', 'a'])
  })

  it('numbers the queue as it merges: the retesting task first, a green task before the goal order', () => {
    const updated = (taskId: string): OrchestratorEvent => ({
      type: 'task-updated-for-merge',
      at,
      taskId,
      target: 'main'
    })
    const state = onItsOwn(
      orchestrator(
        started('d'),
        readyAt('d', 1),
        { type: 'goal-urgency-set', at, goalId: 'g2', urgent: true },
        started('a'),
        readyAt('a', 2),
        updated('a'),
        readyAt('a', 3)
      )
    )
    const place = (of: OrchestratorState, taskId: string): number | null => {
      const task = of.tasks.find(({ id }) => id === taskId)
      if (!task) throw new Error(`no task ${taskId}`)
      return mergeQueuePlace(of, task)
    }
    expect([place(state, 'a'), place(state, 'd'), place(state, 'b')]).toEqual([1, 2, null])
    const retesting = reduceOrchestrator(state, updated('d'))
    expect([place(retesting, 'd'), place(retesting, 'a')]).toEqual([1, 2])
  })

  it('counts tests that taking main in broke as a failed try, and names them once out of tries', () => {
    const retestFails: OrchestratorEvent[] = [
      { type: 'task-updated-for-merge', at, taskId: 'd', target: 'main' },
      { type: 'task-round-failed', at, taskId: 'd' }
    ]
    const state = orchestrator(started('d'), ready('d'), conflict('d'), ready('d'), ...retestFails)
    expect(state.tasks[3]).toMatchObject({
      step: 'checking',
      status: 'running',
      check: { phase: 'fixing', fixingTests: true },
      mergeAttempts: { count: 2, target: 'main', failure: 'tests' }
    })
    expect(mergeTesting(state)).toEqual([])
    const stuck = [ready('d'), ...retestFails].reduce(reduceOrchestrator, state)
    expect(stuck.tasks[3]).toMatchObject({ status: 'stuck', stop: { kind: 'tests-failed' } })
    expect(mergeStuckReason(stuck.tasks[3])).toBe(
      t('orchestrator.mergeFailure.outOfTries', {
        count: MAX_MERGE_ATTEMPTS,
        lastFailure: t('orchestrator.mergeFailure.tests', { target: 'main' })
      })
    )
  })

  it('forgets the tries once the task merges', () => {
    const state = orchestrator(started('d'), ready('d'), conflict('d'), ready('d'), merged('d'))
    expect(state.tasks[3].mergeAttempts).toBeUndefined()
  })
})

describe('undoStep', () => {
  const facts = (patch: Partial<UndoFacts> = {}): UndoFacts => ({
    current: 'main',
    mainDirty: false,
    targetTip: 'merge-d',
    inMain: true,
    branchTip: null,
    ...patch
  })
  const mergedD = (): OrchestratorState => orchestrator(started('d'), ready('d'), merged('d'))

  it('restores main while nothing landed after the merge, and offers a revert commit once something did', () => {
    expect(undoStep(mergedD(), 'd', facts())).toEqual({ step: 'restore' })
    expect(undoStep(mergedD(), 'd', facts({ targetTip: 'later' }))).toEqual({ step: 'revert' })
    expect(undoStep(mergedD(), 'd', facts({ branchTip: 'tip-d' }))).toEqual({ step: 'restore' })
  })

  it('refuses a task Moly did not merge, and one a started task was built on', () => {
    const found = orchestrator(started('d'), ready('d'), {
      type: 'task-found-merged',
      at,
      taskId: 'd'
    })
    expect(undoStep(found, 'd', facts())).toEqual({
      refusal: t('orchestrator.undo.refused.noRecord', { title: 'Task d' })
    })
    const built = orchestrator(started('a'), ready('a'), merged('a'), started('b'))
    expect(undoStep(built, 'a', facts({ targetTip: 'merge-a' }))).toEqual({
      refusal: t('orchestrator.undo.refused.builtOn', { title: 'Task a', dependent: 'Task b' })
    })
    const waiting = orchestrator(started('a'), ready('a'), merged('a'))
    expect(undoStep(waiting, 'a', facts({ targetTip: 'merge-a' }))).toEqual({ step: 'restore' })
  })

  it('refuses a task that needed no code change, as there is no merge to undo', () => {
    const state = orchestrator(started('d'), ready('d'), noChange('d'))
    expect(undoStep(state, 'd', facts())).toEqual({
      refusal: t('orchestrator.undo.refused.noChange', { title: 'Task d' })
    })
  })

  it('refuses a task already sent to GitHub in a pull request', () => {
    const sent = { ...mergedD(), sent: [sentOf({ number: 12, taskIds: ['d'] })] }
    expect(undoStep(sent, 'd', facts())).toEqual({
      refusal: t('orchestrator.undo.refused.sent', { title: 'Task d', number: 12 })
    })
  })

  it('refuses over uncommitted changes, another branch, a merge already gone and a branch name taken', () => {
    const refusal = (patch: Partial<UndoFacts>): unknown => undoStep(mergedD(), 'd', facts(patch))
    expect(refusal({ mainDirty: true })).toEqual({
      refusal: t('orchestrator.undo.refused.mainDirty')
    })
    expect(refusal({ current: null })).toEqual({
      refusal: t('orchestrator.undo.refused.detached', { target: 'main' })
    })
    expect(refusal({ current: 'dev' })).toEqual({
      refusal: t('orchestrator.undo.refused.notOnTarget', { current: 'dev', target: 'main' })
    })
    expect(refusal({ inMain: false })).toEqual({
      refusal: t('orchestrator.undo.refused.notInMain', { title: 'Task d', target: 'main' })
    })
    expect(refusal({ branchTip: 'other' })).toEqual({
      refusal: t('orchestrator.undo.refused.branchTaken', { branch: 'branch-d' })
    })
  })
})

describe('merge events', () => {
  it('keeps the merge on the task, and when it reached main, while it is merged', () => {
    const state = orchestrator(started('d'), ready('d'), merged('d'))
    expect(state.tasks[3]).toMatchObject({
      step: 'merged',
      status: 'idle',
      merge: mergeOf('d'),
      mergedAt: at
    })
    const undone = reduceOrchestrator(state, {
      type: 'merge-undone',
      at,
      taskId: 'd',
      how: 'restore',
      branch: 'b',
      target: 'main'
    })
    expect(undone.tasks[3].mergedAt).toBeUndefined()
  })

  it('keeps the recorded cost from either merge event, and drops it when the task leaves merged', () => {
    const cost = { usd: 4, reported: 0, day: '2026-11-16', todayUsd: 4 }
    const step: OrchestratorEvent = {
      type: 'task-step-reached',
      at,
      taskId: 'd',
      step: 'merged',
      merge: mergeOf('d'),
      cost
    }
    const viaStep = orchestrator(started('d'), ready('d'), step)
    const found: OrchestratorEvent = { type: 'task-found-merged', at, taskId: 'd', cost }
    const viaFound = orchestrator(started('d'), ready('d'), found)
    expect(viaStep.tasks[3].cost).toEqual(cost)
    expect(viaFound.tasks[3].cost).toEqual(cost)
    const undone = reduceOrchestrator(viaStep, {
      type: 'merge-undone',
      at,
      taskId: 'd',
      how: 'restore',
      branch: 'b',
      target: 'main'
    })
    expect(undone.tasks[3].cost).toBeUndefined()
  })

  it('finishes a task that needed no code change as merged, with no merge and no full test run owed', () => {
    const state = orchestrator(started('a'), ready('a'), noChange('a'))
    expect(state.tasks[0]).toMatchObject({ step: 'merged', status: 'idle', noChange: true })
    expect(state.tasks[0].merge).toBeUndefined()
    expect(doneForDependents(state).has('a')).toBe(true)
    expect(state.fullRun.mergedSinceGreen).toEqual([])
    expect(state.fullRun.mergedSinceRun).toEqual([])
  })

  it('sends a task whose merge conflicted back to its builder to fix', () => {
    const state = orchestrator(started('d'), ready('d', true), {
      type: 'task-merge-conflict',
      at,
      taskId: 'd',
      target: 'main'
    })
    expect(state.tasks[3]).toMatchObject({
      step: 'checking',
      status: 'running',
      check: { phase: 'fixing', failedRounds: 0, extraRounds: 0 }
    })
    expect(state.tasks[3].untested).toBeUndefined()
    expect(state.tasks[3].check?.fixingTests).toBeUndefined()
  })

  it('puts an undone task aside without its worktree or merge, and refuses one not merged', () => {
    const undone: OrchestratorEvent = {
      type: 'merge-undone',
      at,
      taskId: 'd',
      how: 'restore',
      branch: 'branch-d',
      target: 'main'
    }
    const state = reduceOrchestrator(orchestrator(started('d'), ready('d'), merged('d')), undone)
    expect(state.tasks[3]).toMatchObject({
      step: 'planning',
      status: 'put-aside',
      putAside: 'merge-undone',
      putAsideAt: at,
      molyTaskId: null
    })
    expect(state.tasks[3].merge).toBeUndefined()
    expect(() => reduceOrchestrator(state, undone)).toThrow(
      t('errors.orchestrator.notMerged', { title: 'Task d' })
    )
  })
})

describe('pull request events', () => {
  const pull: TaskPull = {
    number: 7,
    url: 'https://github.com/acme/shop/pull/7',
    target: 'main',
    head: 'tip-d',
    pushedAt: at,
    remarks: 0,
    by: 'autopilot'
  }
  const opened = (): OrchestratorState =>
    orchestrator(started('d'), ready('d', true), {
      type: 'task-pull-opened',
      at,
      taskId: 'd',
      pull
    })
  const failed = (remarks: number): OrchestratorEvent => ({
    type: 'task-pull-failed',
    at,
    taskId: 'd',
    fixes: ['checks'],
    remarks
  })

  it('waits for GitHub checks once its pull request is open, and keeps the pull request through fixes and pushes', () => {
    expect(opened().tasks[3]).toMatchObject({
      step: 'checking',
      status: 'running',
      check: { phase: 'pull', failedRounds: 0 },
      pull
    })
    const fixing = reduceOrchestrator(opened(), failed(2))
    expect(fixing.tasks[3]).toMatchObject({
      check: { phase: 'fixing', failedRounds: 1 },
      pull: { remarks: 2 }
    })
    expect(fixing.tasks[3].check?.fixingTests).toBeUndefined()
    const later = '2026-11-16T10:00:00.000Z'
    const pushed = reduceOrchestrator(
      reduceOrchestrator(fixing, { type: 'task-checking', at, taskId: 'd', phase: 'tests' }),
      { type: 'task-pull-pushed', at: later, taskId: 'd', head: 'fixed-d' }
    )
    expect(pushed.tasks[3]).toMatchObject({
      check: { phase: 'pull', failedRounds: 1 },
      pull: { head: 'fixed-d', pushedAt: later, remarks: 2 }
    })
  })

  it('is stuck once its pull request failed every round, or stopped on GitHub', () => {
    const outOfRounds = [failed(0), failed(0), failed(0)].reduce(reduceOrchestrator, opened())
    expect(outOfRounds.tasks[3]).toMatchObject({
      status: 'stuck',
      check: { failedRounds: 3 },
      stop: { kind: 'tests-failed', at }
    })
    const stopped = reduceOrchestrator(opened(), {
      type: 'task-pull-stopped',
      at,
      taskId: 'd',
      number: 7,
      reason: 'review'
    })
    expect(stopped.tasks[3]).toMatchObject({
      status: 'stuck',
      pull: { ...pull, stop: { reason: 'review' } },
      stop: { kind: 'needs-author', at }
    })
    expect(() => reduceOrchestrator(orchestrator(started('d')), failed(0))).toThrow(
      t('errors.orchestrator.noPull', { title: 'Task d' })
    )
  })

  it('reads a pull request out of rounds again on Try once more, with every open remark sent back', () => {
    const pushed: OrchestratorEvent = { type: 'task-pull-pushed', at, taskId: 'd', head: 'h' }
    const outOfRounds = [failed(0), pushed, failed(0), pushed, failed(2)].reduce(
      reduceOrchestrator,
      opened()
    )
    const retried = reduceOrchestrator(outOfRounds, { type: 'task-retried', at, taskId: 'd' })
    expect(retried.tasks[3]).toMatchObject({
      status: 'running',
      check: { phase: 'pull', failedRounds: 3, extraRounds: 1 },
      pull: { remarks: 0 }
    })
    const stopped = reduceOrchestrator(opened(), {
      type: 'task-pull-stopped',
      at,
      taskId: 'd',
      number: 7,
      reason: 'failed',
      detail: 'HTTP 502'
    })
    expect(stopped.tasks[3].stop).toEqual({ kind: 'other', at })
    const again = reduceOrchestrator(stopped, { type: 'task-retried', at, taskId: 'd' })
    expect(again.tasks[3].pull).toEqual(pull)
  })

  it('counts fewer remarks as handed over once they are resolved on GitHub', () => {
    const state = [
      failed(3),
      { type: 'task-pull-remarks-resolved', at, taskId: 'd', remarks: 1 } as const
    ].reduce(reduceOrchestrator, opened())
    expect(state.tasks[3].pull?.remarks).toBe(1)
  })

  it('frees its slot while its pull request waits for GitHub, and takes it while its builder fixes', () => {
    const state = reduceOrchestrator(opened(), {
      type: 'settings-changed',
      at,
      settings: { tasksAtOnce: 1 }
    })
    expect(freeSlots(state, 3)).toBe(1)
    expect(freeSlots(reduceOrchestrator(state, failed(0)), 3)).toBe(0)
  })

  it('keeps a pull request merge on the task, and Undo this merge refuses it with where to undo it', () => {
    const state = reduceOrchestrator(opened(), {
      type: 'task-step-reached',
      at,
      taskId: 'd',
      step: 'merged',
      pull
    })
    expect(state.tasks[3]).toMatchObject({ step: 'merged', pull })
    expect(state.tasks[3].merge).toBeUndefined()
    expect(
      undoStep(state, 'd', {
        current: 'main',
        mainDirty: false,
        targetTip: 'x',
        inMain: true,
        branchTip: null
      })
    ).toEqual({
      refusal: t('orchestrator.undo.refused.pullRequest', { title: 'Task d', number: 7 })
    })
  })
})
