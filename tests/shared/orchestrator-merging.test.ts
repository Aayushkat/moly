import { describe, expect, it } from 'vitest'
import { sentOf } from '../fixtures/pull-request'
import {
  acceptOrder,
  mergeHold,
  mergeHoldEnd,
  readyToMerge,
  unblockedReady,
  undoStep,
  type UndoFacts
} from '../../src/shared/orchestrator/merging'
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

describe('readyToMerge', () => {
  it('merges nothing on its own unless Full autopilot has the switch on', () => {
    const state = orchestrator(started('d'), ready('d'))
    expect(readyToMerge(state, at).merge).toEqual([])
    const askMe = reduceOrchestrator(onItsOwn(state), {
      type: 'settings-changed',
      at,
      settings: { autopilot: 'ask-me' }
    })
    expect(readyToMerge(askMe, at).merge).toEqual([])
    expect(ids(readyToMerge(onItsOwn(state), at).merge)).toEqual(['d'])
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
    expect(ids(readyToMerge(state, at).merge)).toEqual(['d', 'a'])
  })

  it('leaves out untested, stuck and unready tasks', () => {
    const state = onItsOwn(
      orchestrator(started('a'), ready('a', true), started('d'), ready('d'), {
        type: 'task-stuck',
        at,
        taskId: 'd'
      })
    )
    expect(readyToMerge(state, at).merge).toEqual([])
  })

  it('leaves a task whose question the clock decided for the author to accept', () => {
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
    expect(readyToMerge(decided, at).merge).toEqual([])
    expect('order' in acceptOrder(decided, 'd')).toBe(true)
    const answered = onItsOwn(orchestrator(started('d'), asked, answer('author'), ready('d')))
    expect(ids(readyToMerge(answered, at).merge)).toEqual(['d'])
  })
})

describe('merges next', () => {
  const conflict = (taskId: string, when = at): OrchestratorEvent => ({
    type: 'task-merge-conflict',
    at: when,
    taskId,
    target: 'main'
  })
  const minutesLater = (minutes: number): string =>
    new Date(Date.parse(at) + minutes * 60_000).toISOString()
  const merges = (state: OrchestratorState, now = at): string[] =>
    ids(readyToMerge(state, now).merge)
  // d conflicted on its merge, then a became ready while d merged main in and re-tested.
  const held = (...events: OrchestratorEvent[]): OrchestratorState =>
    onItsOwn(
      orchestrator(started('d'), ready('d'), conflict('d'), started('a'), ready('a'), ...events)
    )

  it('holds every other merge while the task that conflicted works, then merges it first', () => {
    expect(mergeHold(held(), at)?.id).toBe('d')
    expect(readyToMerge(held(), at)).toEqual({
      merge: [],
      held: {
        holder: expect.objectContaining({ id: 'd' }),
        tasks: [expect.objectContaining({ id: 'a' })]
      }
    })
    expect(merges(held(ready('d')))).toEqual(['d'])
    expect(merges(held(ready('d'), merged('d')))).toEqual(['a'])
    const onGithub: OrchestratorEvent = { type: 'task-found-merged', at, taskId: 'd' }
    expect(merges(held(onGithub))).toEqual(['a'])
  })

  it('keeps the mark with the first task to conflict, from its first conflict', () => {
    const state = held(
      started('b'),
      conflict('a', minutesLater(5)),
      conflict('d', minutesLater(10))
    )
    expect(state.tasks.find(({ id }) => id === 'd')?.mergesNextSince).toBe(at)
    expect(state.tasks.find(({ id }) => id === 'a')?.mergesNextSince).toBeUndefined()
  })

  it('lifts the hold when the task is put aside, stuck, or fails a test round', () => {
    const lifted: OrchestratorEvent[] = [
      { type: 'task-put-aside', at, taskId: 'd' },
      { type: 'task-stuck', at, taskId: 'd' },
      { type: 'task-round-failed', at, taskId: 'd' }
    ]
    for (const event of lifted) {
      expect(mergeHold(held(event), at)).toBeNull()
      expect(merges(held(event))).toEqual(['a'])
    }
  })

  it('lifts the hold while the task waits for the author to accept it', () => {
    expect(merges(held(ready('d', true)))).toEqual(['a'])
  })

  it('lets the tasks the holder depends on merge before it', () => {
    const state = onItsOwn(
      orchestrator(
        started('a'),
        ready('a'),
        merged('a'),
        started('b'),
        conflict('b'),
        ready('b'),
        {
          type: 'merge-undone',
          at,
          taskId: 'a',
          how: 'restore',
          branch: 'branch-a',
          target: 'main'
        },
        started('a'),
        ready('a'),
        started('d'),
        ready('d')
      )
    )
    expect(merges(state)).toEqual(['a'])
  })

  it('lifts the hold after 45 minutes, and the next conflict takes the mark', () => {
    expect(mergeHold(held(), minutesLater(44))?.id).toBe('d')
    expect(mergeHoldEnd(held(), at)).toBe(Date.parse(minutesLater(45)))
    expect(mergeHoldEnd(held(), minutesLater(45))).toBeNull()
    expect(merges(held(ready('d')), minutesLater(45))).toEqual(['a', 'd'])
    const next = held(conflict('a', minutesLater(45)))
    expect(mergeHold(next, minutesLater(45))?.id).toBe('a')
    expect(next.tasks.find(({ id }) => id === 'd')?.mergesNextSince).toBeUndefined()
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
    expect(outOfRounds.tasks[3]).toMatchObject({ status: 'stuck', check: { failedRounds: 3 } })
    const stopped = reduceOrchestrator(opened(), {
      type: 'task-pull-stopped',
      at,
      taskId: 'd',
      number: 7,
      reason: 'review'
    })
    expect(stopped.tasks[3]).toMatchObject({
      status: 'stuck',
      pull: { ...pull, stop: { reason: 'review' } }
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
