import { describe, expect, it } from 'vitest'
import { tasksToStart } from '../../src/shared/orchestrator/queue'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import { finishedGoals } from '../../src/shared/orchestrator/summaries'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'
import { t } from '../../src/renderer/src/strings/t'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-16T09:00:00.000Z'

function board(extra: OrchestratorEvent[] = []): OrchestratorState {
  const events: OrchestratorEvent[] = [
    {
      type: 'goal-added',
      at,
      goal: { id: 'g1', text: 'one', source: { kind: 'words' }, urgent: false }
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
    ...extra
  ]
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

const drop: OrchestratorEvent = {
  type: 'goal-dropped',
  at,
  goalId: 'g1',
  reason: 'in-main',
  detail: 'abc123'
}

describe('goal-dropped', () => {
  it('keeps the goal with its reason and starts none of its unstarted tasks', () => {
    const dropped = reduceOrchestrator(board(), drop)
    expect(dropped.goals[0]).toMatchObject({
      dropped: { at, reason: 'in-main', detail: 'abc123' }
    })
    expect(dropped.tasks).toEqual([])
    expect(tasksToStart(dropped, 5, 3)).toEqual([])
  })

  it('leaves a task that already started and a task in main', () => {
    const started = board([
      { type: 'task-step-reached', at, taskId: 'a', step: 'merged' },
      { type: 'task-step-reached', at, taskId: 'b', step: 'checking' }
    ])
    expect(reduceOrchestrator(started, drop).tasks.map(({ id }) => id)).toEqual(['a', 'b'])
  })

  it('is not summarised as a finished goal', () => {
    const merged = board([
      { type: 'task-step-reached', at, taskId: 'a', step: 'merged' },
      { type: 'task-step-reached', at, taskId: 'b', step: 'merged' }
    ])
    expect(finishedGoals(merged)).toHaveLength(1)
    expect(finishedGoals(reduceOrchestrator(merged, drop))).toEqual([])
  })

  it('ends planning, so its planner session is no longer waited for', () => {
    const unplanned = reduceOrchestrator(newOrchestrator('p', []), {
      type: 'goal-added',
      at,
      goal: { id: 'g2', text: 'x', source: { kind: 'words' }, urgent: false }
    })
    expect(unplanned.goals[0].plan.state).toBe('planning')
    const dropped = reduceOrchestrator(unplanned, { ...drop, goalId: 'g2' })
    expect(dropped.goals[0].plan).toEqual({ state: 'planned' })
  })

  it('refuses a goal that is already dropped', () => {
    expect(() => reduceOrchestrator(reduceOrchestrator(board(), drop), drop)).toThrow(
      t('errors.orchestrator.alreadyLeft', { id: 'g1' })
    )
  })
})
