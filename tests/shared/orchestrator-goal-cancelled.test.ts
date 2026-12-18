import { describe, expect, it } from 'vitest'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'
import { takenTicketIds } from '../../src/shared/orchestrator/linear-work'
import { t } from '../../src/renderer/src/strings/t'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-16T09:00:00.000Z'
const ticket = { provider: 'linear' as const, id: 'M-1', title: 'T', url: 'u' }

function board(): OrchestratorState {
  const events: OrchestratorEvent[] = [
    {
      type: 'goal-added',
      at,
      goal: { id: 'g1', text: 'one', source: { kind: 'ticket', ticket }, urgent: false }
    },
    {
      type: 'goal-added',
      at,
      goal: { id: 'g2', text: 'two', source: { kind: 'words' }, urgent: false }
    },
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
      tasks: [{ id: 'c', title: 'c', dependsOn: ['a'], ...TASK_PLAN }]
    },
    { type: 'task-step-reached', at, taskId: 'a', step: 'merged' },
    {
      type: 'question-asked',
      at,
      question: { id: 'q', taskId: 'b', text: 'Which?', options: ['x'], suggested: null }
    },
    {
      type: 'stop-raised',
      at,
      stop: { id: 's', taskId: 'b', about: 'plan', reason: 'deleting-data', text: 'Ok?' }
    }
  ]
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

describe('goal-cancelled', () => {
  const cancelled = reduceOrchestrator(board(), { type: 'goal-cancelled', at, goalId: 'g1' })

  it('removes the goal with all its tasks, those already in main too, and their questions and stops', () => {
    expect(cancelled.goals.map(({ id }) => id)).toEqual(['g2'])
    expect(cancelled.tasks.map(({ id }) => id)).toEqual(['c'])
    expect(cancelled.questions).toEqual([])
    expect(cancelled.stops).toEqual([])
  })

  it('frees the tasks of other goals that waited for a removed task', () => {
    expect(cancelled.tasks[0].dependsOn).toEqual([])
  })

  it('remembers the ticket, so reading the tracker does not take it again', () => {
    expect(takenTicketIds(cancelled)).toEqual(new Set(['M-1']))
  })

  it('refuses a goal that is not there', () => {
    expect(() =>
      reduceOrchestrator(cancelled, { type: 'goal-cancelled', at, goalId: 'g1' })
    ).toThrow(t('errors.unknown.goal', { id: 'g1' }))
  })

  it('refuses a goal that is already finished', () => {
    const finished = reduceOrchestrator(board(), {
      type: 'goal-finished',
      at,
      goalId: 'g2',
      summary: {
        tasks: 1,
        landing: 'main',
        minutes: 1,
        answeredByAuthor: 0,
        decidedByAgent: 0,
        remarksFixed: 0
      },
      lessons: []
    })
    expect(() =>
      reduceOrchestrator(finished, { type: 'goal-cancelled', at, goalId: 'g2' })
    ).toThrow(t('errors.orchestrator.alreadyFinished', { id: 'g2' }))
  })
})
