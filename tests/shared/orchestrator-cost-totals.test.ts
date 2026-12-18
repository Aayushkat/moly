import { describe, expect, it } from 'vitest'
import { weekStart } from '../../src/shared/day'
import { costTotals } from '../../src/shared/orchestrator/cost-totals'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'
import type { SessionCost } from '../../src/shared/types'
import { TASK_PLAN } from '../fixtures/orchestrator'

const NOW = new Date(2026, 10, 18, 12).getTime()
const TODAY = '2026-11-18'
const at = new Date(NOW).toISOString()

function withTasks(...merged: { id: string; at: string; cost: SessionCost }[]): OrchestratorState {
  const events: OrchestratorEvent[] = [
    {
      type: 'goal-added',
      at,
      goal: { id: 'g', text: 'goal', source: { kind: 'words' }, urgent: false }
    },
    {
      type: 'tasks-planned',
      at,
      goalId: 'g',
      tasks: merged.map(({ id }) => ({ id, title: id, dependsOn: [], ...TASK_PLAN }))
    },
    ...merged.flatMap(({ id, at: mergedAt, cost }): OrchestratorEvent[] => [
      { type: 'task-started', at, taskId: id, molyTaskId: `moly-${id}` },
      { type: 'task-found-merged', at: mergedAt, taskId: id, cost }
    ])
  ]
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

describe('costTotals', () => {
  it('reads tokens and dollars as not reported, never zero, when the agent gave none', () => {
    const state = withTasks({ id: 'a', at, cost: { reported: 0, day: TODAY, todayUsd: 0 } })
    expect(costTotals(state, [], NOW).goals[0]?.tickets[0]).toMatchObject({
      usd: null,
      tokens: null
    })
  })

  it('counts a task merged this week whole', () => {
    const early = new Date(weekStart(NOW) + 3_600_000).toISOString()
    const state = withTasks({
      id: 'a',
      at: early,
      cost: { usd: 5, reported: 5, day: '2026-11-16', todayUsd: 2 }
    })
    expect(costTotals(state, [], NOW)).toMatchObject({ todayUsd: 0, weekUsd: 5, allTimeUsd: 5 })
  })

  it('leaves a task merged before this week out of the week', () => {
    const before = new Date(weekStart(NOW) - 1000).toISOString()
    const state = withTasks({
      id: 'a',
      at: before,
      cost: { usd: 5, reported: 5, day: '2026-11-10', todayUsd: 5 }
    })
    expect(costTotals(state, [], NOW)).toMatchObject({ weekUsd: 0, allTimeUsd: 5 })
  })

  it('counts a live task by its sessions: today in the week, the whole in all time', () => {
    const state = withTasks({ id: 'a', at, cost: { reported: 0, day: TODAY, todayUsd: 0 } })
    const task = state.tasks[0]
    const live: OrchestratorState = {
      ...state,
      tasks: [{ ...task, cost: undefined, mergedAt: undefined }]
    }
    const sessions = [
      { taskId: 'moly-a', cost: { usd: 4, reported: 4, day: TODAY, todayUsd: 1, model: 'm' } }
    ]
    const totals = costTotals(live, sessions, NOW)
    expect(totals).toMatchObject({ todayUsd: 1, weekUsd: 1, allTimeUsd: 4 })
    expect(totals.goals[0]?.tickets[0]).toMatchObject({ usd: 4, model: 'm' })
  })
})
