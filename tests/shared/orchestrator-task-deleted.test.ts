import { describe, expect, it } from 'vitest'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'
import { t } from '../../src/renderer/src/strings/t'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-16T09:00:00.000Z'

function planned(): OrchestratorState {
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
        { id: 'b', title: 'b', dependsOn: ['a'], ...TASK_PLAN }
      ]
    },
    { type: 'task-put-aside', at, taskId: 'a' }
  ]
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

describe('task-deleted', () => {
  it('drops a put-aside task and frees the tasks that waited for it', () => {
    const state = reduceOrchestrator(planned(), { type: 'task-deleted', at, taskId: 'a' })
    expect(state.tasks.map(({ id }) => id)).toEqual(['b'])
    expect(state.tasks[0].dependsOn).toEqual([])
  })

  it('drops the questions and stops raised on the task', () => {
    const raised = reduceOrchestrator(
      reduceOrchestrator(planned(), {
        type: 'question-asked',
        at,
        question: { id: 'q', taskId: 'a', text: 'Which?', options: ['x'], suggested: null }
      }),
      {
        type: 'stop-raised',
        at,
        stop: { id: 's', taskId: 'a', about: 'plan', reason: 'deleting-data', text: 'Ok?' }
      }
    )
    expect(raised.questions).toHaveLength(1)
    expect(raised.stops).toHaveLength(1)
    const state = reduceOrchestrator(raised, { type: 'task-deleted', at, taskId: 'a' })
    expect(state.questions).toEqual([])
    expect(state.stops).toEqual([])
  })

  it('refuses a task that is not put aside', () => {
    expect(() => reduceOrchestrator(planned(), { type: 'task-deleted', at, taskId: 'b' })).toThrow(
      t('errors.orchestrator.notPutAside', { title: 'b' })
    )
  })
})

describe('leftovers-removed', () => {
  it('drops the put-aside tasks it names', () => {
    const state = reduceOrchestrator(planned(), {
      type: 'leftovers-removed',
      at,
      reason: 'in-main',
      tasks: [{ taskId: 'a', title: 'a' }]
    })
    expect(state.tasks.map(({ id }) => id)).toEqual(['b'])
  })

  it('refuses the lot when one is not put aside', () => {
    expect(() =>
      reduceOrchestrator(planned(), {
        type: 'leftovers-removed',
        at,
        reason: 'in-main',
        tasks: [
          { taskId: 'a', title: 'a' },
          { taskId: 'b', title: 'b' }
        ]
      })
    ).toThrow(t('errors.orchestrator.notPutAside', { title: 'b' }))
  })
})
