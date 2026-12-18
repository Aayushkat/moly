import { describe, expect, it } from 'vitest'
import {
  finishedQueuedGoals,
  leftoverCandidates
} from '../../src/shared/orchestrator/finished-goals'
import { forgottenAside, isAuthorAside, putAsideBy } from '../../src/shared/orchestrator/put-aside'
import { heldGoalIds } from '../../src/shared/orchestrator/hold'
import { t } from '../../src/renderer/src/strings/t'
import { heldToContinue, mayStart, tasksToStart } from '../../src/shared/orchestrator/queue'
import { dueQuestions } from '../../src/shared/orchestrator/questions'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type GoalSource,
  type OrchestratorEvent,
  type OrchestratorState,
  type OrchestratorTask
} from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-12-01T09:00:00.000Z'
const later = new Date('2026-12-09T09:00:00.000Z')
const closed = new Map([['M-1', { name: 'Done', type: 'completed' }]])

const apply = (state: OrchestratorState, ...events: OrchestratorEvent[]): OrchestratorState =>
  events.reduce(reduceOrchestrator, state)

const ticket = (id: string): GoalSource => ({
  kind: 'ticket',
  ticket: { provider: 'linear', id, title: id, url: `u/${id}` }
})

function goal(id: string, ...taskIds: string[]): OrchestratorEvent[] {
  return [
    {
      type: 'goal-added',
      at,
      goal: { id, text: id, source: id === 'a' ? ticket('M-1') : { kind: 'words' }, urgent: false }
    },
    {
      type: 'tasks-planned',
      at,
      goalId: id,
      tasks: taskIds.map((taskId) => ({ id: taskId, title: taskId, dependsOn: [], ...TASK_PLAN }))
    }
  ]
}

const started = (taskId: string): OrchestratorEvent => ({
  type: 'task-started',
  at,
  taskId,
  molyTaskId: `worktree-${taskId}`
})
const held = (goalId: string): OrchestratorEvent => ({ type: 'goal-held', at, goalId })
const resumed = (goalId: string): OrchestratorEvent => ({ type: 'goal-resumed', at, goalId })
const settings: OrchestratorEvent = {
  type: 'settings-changed',
  at,
  settings: { tasksAtOnce: 1 }
}

function taskOf(state: OrchestratorState, id: string): OrchestratorTask {
  const found = state.tasks.find((task) => task.id === id)
  if (!found) throw new Error(`the board has no task ${id}`)
  return found
}
const onHold = (title: string): string => t('errors.orchestrator.onHold', { title })
const ids = (tasks: readonly OrchestratorTask[]): string[] => tasks.map(({ id }) => id)

// Goal a builds a1, has a2 stuck, a3 merged and a4 queued; goal b waits with b1. One slot.
const board = (): OrchestratorState =>
  apply(
    newOrchestrator('p', []),
    settings,
    ...goal('a', 'a1', 'a2', 'a3', 'a4'),
    ...goal('b', 'b1'),
    started('a1'),
    started('a2'),
    { type: 'task-stuck', at, taskId: 'a2', kind: 'other' },
    started('a3'),
    { type: 'task-step-reached', at, taskId: 'a3', step: 'merged' }
  )

describe('goal-held', () => {
  it('puts the started tasks at work aside as held, and leaves stuck, merged and queued ones', () => {
    const state = apply(board(), held('a'))
    expect(state.goals[0].heldAt).toBe(at)
    expect(taskOf(state, 'a1')).toMatchObject({ status: 'put-aside', putAside: 'held' })
    expect(taskOf(state, 'a2').status).toBe('stuck')
    expect(taskOf(state, 'a3').step).toBe('merged')
    expect(taskOf(state, 'a4').status).toBe('queued')
  })

  it('leaves a task the author put aside before as theirs', () => {
    const state = apply(board(), { type: 'task-put-aside', at, taskId: 'a1' }, held('a'))
    expect(taskOf(state, 'a1').putAside).toBe('author')
  })

  it('frees the slot, so the next goal starts while no task of the held goal does', () => {
    expect(ids(tasksToStart(board(), Infinity, 3))).toEqual([])
    const state = apply(board(), held('a'))
    expect(ids(tasksToStart(state, Infinity, 3))).toEqual(['b1'])
    expect(mayStart(taskOf(state, 'a4'), heldGoalIds(state))).toBe(false)
  })

  it('refuses a goal already held, and resuming one that is not', () => {
    expect(() => apply(board(), held('a'), held('a'))).toThrow(
      t('errors.orchestrator.alreadyHeld', { id: 'a' })
    )
    expect(() => apply(board(), resumed('a'))).toThrow(
      t('errors.orchestrator.notHeld', { id: 'a' })
    )
  })

  it('lets no task of the held goal go on, its stuck task neither', () => {
    const state = apply(board(), held('a'))
    expect(() => apply(state, { type: 'task-resumed', at, taskId: 'a1' })).toThrow(onHold('a1'))
    expect(() => apply(state, { type: 'task-retried', at, taskId: 'a2' })).toThrow(onHold('a2'))
    expect(() =>
      apply(state, { type: 'task-auto-retried', at, taskId: 'a2', cause: 'waited' })
    ).toThrow(onHold('a2'))
  })

  it('keeps the held reason against putting aside again, and lets the stuck task be put aside', () => {
    const state = apply(board(), held('a'), resumed('a'))
    expect(() => apply(state, { type: 'task-put-aside', at, taskId: 'a1' })).toThrow(onHold('a1'))
    const kept = apply(board(), held('a'), { type: 'task-put-aside', at, taskId: 'a2' })
    expect(taskOf(kept, 'a2').putAside).toBe('author')
  })
})

describe('goal-resumed', () => {
  it('lets its queued tasks start again and leaves its held tasks for heldToContinue', () => {
    const state = apply(board(), held('a'), resumed('a'))
    expect(state.goals[0].heldAt).toBeUndefined()
    expect(taskOf(state, 'a1').putAside).toBe('held')
    expect(mayStart(taskOf(state, 'a4'), heldGoalIds(state))).toBe(true)
  })
})

describe('heldToContinue', () => {
  const building = (): OrchestratorState =>
    apply(
      newOrchestrator('p', []),
      settings,
      ...goal('a', 'a1', 'a2'),
      ...goal('b', 'b1'),
      started('a1'),
      started('a2'),
      { type: 'task-step-reached', at, taskId: 'a2', step: 'ready' },
      started('b1')
    )

  it('lists nothing while the goal is held', () => {
    expect(heldToContinue(apply(building(), held('a')), Infinity, 3)).toEqual([])
  })

  it('continues a task that needs no slot at once, and one that does only when a slot is free', () => {
    const state = apply(building(), held('a'), resumed('a'))
    expect(ids(heldToContinue(state, Infinity, 3))).toEqual(['a2'])
    const freed = apply(state, { type: 'task-put-aside', at, taskId: 'b1' })
    expect(ids(heldToContinue(freed, Infinity, 3))).toEqual(['a1', 'a2'])
    expect(ids(heldToContinue(freed, 0, 3))).toEqual(['a2'])
  })

  it('goes in goal order within the free slots', () => {
    const state = apply(
      newOrchestrator('p', []),
      { type: 'settings-changed', at, settings: { tasksAtOnce: 2 } },
      ...goal('a', 'a1'),
      ...goal('b', 'b1', 'b2'),
      started('a1'),
      started('b1'),
      held('a'),
      held('b'),
      { type: 'goal-moved', at, goalId: 'b', index: 0 },
      resumed('b'),
      resumed('a')
    )
    expect(ids(heldToContinue(state, Infinity, 3))).toEqual(['b1', 'a1'])
    expect(ids(heldToContinue(state, 1, 3))).toEqual(['b1'])
  })

  it('gives no slot to a task at its goal’s limit, so the next goal’s task takes it', () => {
    const state = apply(
      newOrchestrator('p', []),
      settings,
      ...goal('a', 'a1'),
      ...goal('b', 'b1'),
      started('a1'),
      started('b1'),
      held('a'),
      held('b'),
      resumed('a'),
      resumed('b')
    )
    const reached = [{ limit: 'goal' as const, goalId: 'a' }]
    expect(ids(heldToContinue(state, 1, 3, reached))).toEqual(['b1'])
  })
})

describe('what Moly does on its own skips held work', () => {
  const asked = (taskId: string): OrchestratorEvent => ({
    type: 'question-asked',
    at,
    question: { id: `q-${taskId}`, taskId, text: '?', options: ['yes'], suggested: 'yes' }
  })

  it('lets no question of a held goal run out of time, its stuck task’s either', () => {
    const state = apply(board(), asked('a1'), asked('a2'))
    expect(dueQuestions(state, later)).toHaveLength(2)
    expect(dueQuestions(apply(state, held('a')), later)).toEqual([])
  })

  it('never drops a held goal whose ticket closed', () => {
    const state = apply(newOrchestrator('p', []), ...goal('a', 'a1'))
    expect(finishedQueuedGoals(state, closed, new Map())).toHaveLength(1)
    expect(finishedQueuedGoals(apply(state, held('a')), closed, new Map())).toEqual([])
  })

  it('never removes the work of a held task, nor of a task the author put aside in a held goal', () => {
    const asideByAuthor = apply(board(), { type: 'task-put-aside', at, taskId: 'a1' })
    expect(leftoverCandidates(asideByAuthor, closed, new Map())).toHaveLength(1)
    expect(leftoverCandidates(apply(asideByAuthor, held('a')), closed, new Map())).toEqual([])
    expect(leftoverCandidates(apply(board(), held('a'), resumed('a')), closed, new Map())).toEqual(
      []
    )
  })

  it('neither lists a held task as put aside by the author nor reminds of it', () => {
    const state = apply(board(), held('a'))
    expect(putAsideBy('held')).toBe('author')
    expect(isAuthorAside(taskOf(state, 'a1'))).toBe(false)
    expect(forgottenAside(state, later)).toEqual([])
  })

  it('refuses to delete a held task', () => {
    expect(() => apply(board(), held('a'), { type: 'task-deleted', at, taskId: 'a1' })).toThrow(
      onHold('a1')
    )
  })
})
