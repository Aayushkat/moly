import { describe, expect, it } from 'vitest'
import {
  goalSpend,
  limitsReached,
  taskSpend,
  withinLimits
} from '../../src/shared/orchestrator/spend'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorSettings,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'
import { withCost } from '../../src/shared/session-cost'
import type { SessionCost } from '../../src/shared/types'
import type { SessionSpendRow } from '../../src/shared/orchestrator/spend'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-16T09:00:00.000Z'
const TODAY = '2026-11-16'

function costed(taskId: string, usd: number, todayUsd = usd, day = TODAY): SessionSpendRow {
  return { taskId, cost: { usd, reported: usd, day, todayUsd } }
}

function build(...events: OrchestratorEvent[]): OrchestratorState {
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

// With a task waiting, the goal has one more task that starts after the first.
function goalWithTask(
  goalId: string,
  taskId: string,
  molyTaskId: string,
  withTaskWaiting = false
): OrchestratorEvent[] {
  const waiting = { id: `${goalId}-next`, title: 'next', dependsOn: [taskId], ...TASK_PLAN }
  return [
    {
      type: 'goal-added',
      at,
      goal: { id: goalId, text: goalId, source: { kind: 'words' }, urgent: false }
    },
    {
      type: 'tasks-planned',
      at,
      goalId,
      tasks: [
        { id: taskId, title: taskId, dependsOn: [], ...TASK_PLAN },
        ...(withTaskWaiting ? [waiting] : [])
      ]
    },
    { type: 'task-started', at, taskId, molyTaskId }
  ]
}

function limits(settings: Partial<OrchestratorSettings>): OrchestratorEvent {
  return { type: 'settings-changed', at, settings }
}

describe('withCost', () => {
  it('adds what the session spent since the last report to the total and to today', () => {
    const first = withCost(undefined, 1.5, TODAY)
    expect(first).toEqual({ usd: 1.5, reported: 1.5, day: TODAY, todayUsd: 1.5 })
    expect(withCost(first, 2, TODAY)).toEqual({ usd: 2, reported: 2, day: TODAY, todayUsd: 2 })
  })

  it('starts today again on a new day and keeps the total', () => {
    const before: SessionCost = { usd: 4, reported: 4, day: '2026-11-15', todayUsd: 3 }
    expect(withCost(before, 5, TODAY)).toEqual({ usd: 5, reported: 5, day: TODAY, todayUsd: 1 })
  })

  it('treats a lower running total as a fresh count from the same session', () => {
    const before: SessionCost = { usd: 4, reported: 4, day: TODAY, todayUsd: 4 }
    expect(withCost(before, 1, TODAY)).toEqual({ usd: 5, reported: 1, day: TODAY, todayUsd: 5 })
  })

  it('keeps counting from the new run after a restart, not from the old total', () => {
    let cost: SessionCost | undefined = { usd: 4, reported: 4, day: TODAY, todayUsd: 4 }
    for (const amount of [1, 1.5, 2, 2.5]) cost = withCost(cost, amount, TODAY)
    expect(cost.usd).toBe(6.5)
  })
})

describe('spend per task and goal', () => {
  const state = build(...goalWithTask('g1', 't1', 'moly-1'), ...goalWithTask('g2', 't2', 'moly-2'))
  const sessions = [
    costed('moly-1', 3, 1),
    costed('moly-1', 2, 2),
    costed('moly-2', 4, 4, '2026-11-15'),
    costed('other', 100)
  ]

  it('sums the sessions of a task, in total and for today', () => {
    expect(taskSpend({ molyTaskId: 'moly-1' }, sessions, TODAY)).toEqual({ total: 5, today: 3 })
    expect(taskSpend({ molyTaskId: 'moly-2' }, sessions, TODAY)).toEqual({ total: 4, today: 0 })
    expect(taskSpend({ molyTaskId: null }, sessions, TODAY)).toEqual({ total: 0, today: 0 })
  })

  it('counts a recorded cost instead of the sessions still left, and its day as today', () => {
    const cost: SessionCost = { usd: 9, reported: 0, day: TODAY, todayUsd: 6 }
    expect(taskSpend({ molyTaskId: 'moly-1', cost }, sessions, TODAY)).toEqual({
      total: 9,
      today: 6
    })
    expect(taskSpend({ molyTaskId: null, cost }, [], '2026-11-17')).toEqual({ total: 9, today: 0 })
  })

  it('sums the tasks of a goal and ignores sessions of other tasks', () => {
    expect(goalSpend(state, sessions, 'g1', TODAY)).toEqual({ total: 5, today: 3 })
  })
})

describe('limitsReached', () => {
  const base = [
    ...goalWithTask('g1', 't1', 'moly-1', true),
    ...goalWithTask('g2', 't2', 'moly-2', true)
  ]

  it('reaches nothing while the limits are off', () => {
    const state = build(...base)
    expect(limitsReached(state, [costed('moly-1', 1000)], TODAY)).toEqual([])
  })

  it('reaches the same limits whether cost is shown or not', () => {
    const spent = [costed('moly-1', 10)]
    const hidden = build(...base, limits({ goalLimitUsd: 10, showCost: false }))
    const shown = build(...base, limits({ goalLimitUsd: 10, showCost: true }))
    expect(limitsReached(hidden, spent, TODAY)).toEqual([{ limit: 'goal', goalId: 'g1' }])
    expect(limitsReached(shown, spent, TODAY)).toEqual(limitsReached(hidden, spent, TODAY))
  })

  it('reaches the goal limit for the goal that spent it, and only that goal', () => {
    const state = build(...base, limits({ goalLimitUsd: 10 }))
    const reached = limitsReached(state, [costed('moly-1', 10), costed('moly-2', 9.99)], TODAY)
    expect(reached).toEqual([{ limit: 'goal', goalId: 'g1' }])
  })

  it('reaches the day limit across goals, counting only today', () => {
    const state = build(...base, limits({ dayLimitUsd: 10 }))
    expect(
      limitsReached(state, [costed('moly-1', 50, 4), costed('moly-2', 50, 5.99)], TODAY)
    ).toEqual([])
    expect(limitsReached(state, [costed('moly-1', 50, 4), costed('moly-2', 50, 6)], TODAY)).toEqual(
      [{ limit: 'day' }]
    )
  })

  it('leaves a goal with no task waiting out of the stop', () => {
    const merged: OrchestratorEvent = {
      type: 'task-step-reached',
      at,
      taskId: 't1',
      step: 'merged'
    }
    const state = build(...goalWithTask('g1', 't1', 'moly-1'), limits({ goalLimitUsd: 10 }), merged)
    expect(limitsReached(state, [costed('moly-1', 50)], TODAY)).toEqual([])
  })

  it('stops a new day from carrying yesterday forward', () => {
    const state = build(...base, limits({ dayLimitUsd: 10 }))
    expect(limitsReached(state, [costed('moly-1', 50, 50, '2026-11-15')], TODAY)).toEqual([])
  })
})

describe('withinLimits', () => {
  const state = build(
    ...goalWithTask('g1', 't1', 'moly-1'),
    {
      type: 'goal-added',
      at,
      goal: { id: 'g2', text: 'g2', source: { kind: 'words' }, urgent: false }
    },
    {
      type: 'tasks-planned',
      at,
      goalId: 'g2',
      tasks: [{ id: 't2', title: 't2', dependsOn: [], ...TASK_PLAN }]
    }
  )
  const queued = state.tasks[1]

  it('lets a task start when nothing is reached', () => {
    expect(withinLimits(queued, [])).toBe(true)
  })

  it('stops every task at the day limit', () => {
    expect(withinLimits(queued, [{ limit: 'day' }])).toBe(false)
  })

  it('stops only the tasks of a goal at its limit', () => {
    expect(withinLimits(queued, [{ limit: 'goal', goalId: 'g1' }])).toBe(true)
    expect(withinLimits(queued, [{ limit: 'goal', goalId: 'g2' }])).toBe(false)
  })
})
