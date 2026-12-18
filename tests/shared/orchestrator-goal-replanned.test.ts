import { describe, expect, it } from 'vitest'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'
import { t } from '../../src/renderer/src/strings/t'
import { parseEvent } from '../../src/main/orchestrator/schema'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-16T09:00:00.000Z'

const goalAdded = (id: string): OrchestratorEvent => ({
  type: 'goal-added',
  at,
  goal: { id, text: id, source: { kind: 'words' }, urgent: false }
})

function board(extra: OrchestratorEvent[] = []): OrchestratorState {
  const events: OrchestratorEvent[] = [
    goalAdded('g1'),
    goalAdded('g2'),
    {
      type: 'tasks-planned',
      at,
      goalId: 'g1',
      tasks: [
        { id: 'a', title: 'a', dependsOn: [], ...TASK_PLAN },
        { id: 'b', title: 'b', dependsOn: ['a'], ...TASK_PLAN }
      ]
    },
    {
      type: 'tasks-planned',
      at,
      goalId: 'g2',
      tasks: [{ id: 'c', title: 'c', dependsOn: ['b'], ...TASK_PLAN }]
    },
    ...extra
  ]
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

const replan: OrchestratorEvent = { type: 'goal-replanned', at, goalId: 'g1' }
const remove: OrchestratorEvent = { type: 'goal-deleted', at, goalId: 'g1', title: 'one' }
const start = (taskId: string): OrchestratorEvent => ({
  type: 'task-started',
  at,
  taskId,
  molyTaskId: `w-${taskId}`
})

describe('goal-replanned', () => {
  it('removes unstarted tasks with their stops, questions and dependencies, and keeps the place', () => {
    const state = board([
      {
        type: 'stop-raised',
        at,
        stop: { id: 's', taskId: 'b', about: 'plan', reason: 'payments', text: 'pay' }
      },
      {
        type: 'question-asked',
        at,
        question: { id: 'q', taskId: 'b', text: '?', options: ['y'], suggested: null }
      }
    ])
    const next = reduceOrchestrator(state, replan)
    expect(next.goals.map(({ id }) => id)).toEqual(['g1', 'g2'])
    expect(next.goals[0].plan).toEqual({ state: 'planning', plannerSessionId: null })
    expect(next.tasks.map(({ id }) => id)).toEqual(['c'])
    expect(next.tasks[0].dependsOn).toEqual([])
    expect(next.stops).toEqual([])
    expect(next.questions).toEqual([])
  })

  it('keeps a task that started', () => {
    const next = reduceOrchestrator(board([start('a')]), replan)
    expect(next.tasks.map(({ id }) => id)).toEqual(['a', 'c'])
  })
})

describe('goal-replanned refusals', () => {
  it('refuses a goal that is still being planned', () => {
    const planning = reduceOrchestrator(board(), {
      type: 'goal-added',
      at,
      goal: { id: 'g3', text: 'three', source: { kind: 'words' }, urgent: false }
    })
    expect(() =>
      reduceOrchestrator(planning, { type: 'goal-replanned', at, goalId: 'g3' })
    ).toThrow(t('errors.orchestrator.notPlanned', { id: 'g3' }))
  })

  it('keeps a task whose merge was undone', () => {
    const state = board()
    const undone = {
      ...state,
      tasks: state.tasks.map((task) =>
        task.id === 'a'
          ? { ...task, status: 'put-aside' as const, putAside: 'merge-undone' as const }
          : task
      )
    }
    expect(reduceOrchestrator(undone, replan).tasks.map(({ id }) => id)).toContain('a')
  })
})

describe('goal-deleted', () => {
  it('removes the goal and its tasks', () => {
    const next = reduceOrchestrator(board(), remove)
    expect(next.goals.map(({ id }) => id)).toEqual(['g2'])
    expect(next.tasks.map(({ id }) => id)).toEqual(['c'])
  })

  it('keeps the ticket of a deleted goal off the board', () => {
    const ticket = { provider: 'linear', id: 'ENG-1', title: 'T', url: 'u' }
    const state = [
      {
        type: 'goal-added',
        at,
        goal: { id: 'gt', text: 't', source: { kind: 'ticket', ticket }, urgent: false }
      },
      { type: 'goal-deleted', at, goalId: 'gt', title: 't' }
    ] as OrchestratorEvent[]
    expect(state.reduce(reduceOrchestrator, newOrchestrator('p', [])).cancelledTickets).toEqual([
      'ENG-1'
    ])
  })

  it('is refused once a task started, also when its merge was undone', () => {
    expect(() => reduceOrchestrator(board([start('a')]), remove)).toThrow(
      t('errors.orchestrator.goalStarted', { id: 'g1' })
    )
    const state = board()
    const undone = {
      ...state,
      tasks: state.tasks.map((task) =>
        task.id === 'a'
          ? { ...task, status: 'put-aside' as const, putAside: 'merge-undone' as const }
          : task
      )
    }
    expect(() => reduceOrchestrator(undone, remove)).toThrow(
      t('errors.orchestrator.goalStarted', { id: 'g1' })
    )
  })
})

it('reads both events from the saved log and refuses one without its goal', () => {
  expect(parseEvent(replan)).toEqual(replan)
  expect(parseEvent(remove)).toEqual(remove)
  expect(parseEvent({ ...remove, goalId: undefined } as unknown as OrchestratorEvent)).toBeNull()
})
