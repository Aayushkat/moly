import { shorten } from '../latest-sentence'
import { t } from '../../renderer/src/strings/t'
import { sumCosts } from '../session-cost'
import type { Session, SessionCost } from '../types'
import type { OrchestratorState, OrchestratorTask } from './state'

export type SessionSpendRow = Pick<Session, 'taskId' | 'cost'>

interface Spend {
  total: number
  today: number
}

export type LimitReached = { limit: 'day' } | { limit: 'goal'; goalId: string }

// What the live sessions of a Moly task cost, as one record; null when none has a cost.
export function sessionsCost(
  sessions: readonly SessionSpendRow[],
  molyTaskId: string | null | undefined,
  day: string
): SessionCost | null {
  if (!molyTaskId) return null
  const costs = sessions.flatMap((session) =>
    session.taskId === molyTaskId && session.cost ? [session.cost] : []
  )
  return sumCosts(costs, day)
}

// A task that has its cost recorded is counted by that record alone: its sessions, if any are
// left, are already in it.
export function taskSpend(
  task: Pick<OrchestratorTask, 'molyTaskId' | 'cost'>,
  sessions: readonly SessionSpendRow[],
  day: string
): Spend {
  const cost = task.cost ?? sessionsCost(sessions, task.molyTaskId, day)
  if (cost?.usd === undefined) return { total: 0, today: 0 }
  return { total: cost.usd, today: cost.day === day ? cost.todayUsd : 0 }
}

function sum(spends: Spend[]): Spend {
  return spends.reduce(
    (all, one) => ({ total: all.total + one.total, today: all.today + one.today }),
    { total: 0, today: 0 }
  )
}

export function goalSpend(
  state: OrchestratorState,
  sessions: readonly SessionSpendRow[],
  goalId: string,
  day: string
): Spend {
  return sum(
    state.tasks
      .filter((task) => task.goalId === goalId)
      .map((task) => taskSpend(task, sessions, day))
  )
}

// The limits spent so far. Each is a plain check against what the sessions of the tasks cost.
// A goal counts only while it has a task waiting to start; the stop means nothing to a finished one.
export function limitsReached(
  state: OrchestratorState,
  sessions: readonly SessionSpendRow[],
  day: string
): LimitReached[] {
  const { goalLimitUsd, dayLimitUsd } = state.settings
  const reached: LimitReached[] = []
  const today = sum(state.tasks.map((task) => taskSpend(task, sessions, day))).today
  if (dayLimitUsd !== null && today >= dayLimitUsd) reached.push({ limit: 'day' })
  if (goalLimitUsd !== null)
    for (const { id } of state.goals) {
      const waiting = state.tasks.some(
        (task) => task.goalId === id && task.step === 'planning' && task.status === 'queued'
      )
      if (waiting && goalSpend(state, sessions, id, day).total >= goalLimitUsd)
        reached.push({ limit: 'goal', goalId: id })
    }
  return reached
}

export function withinLimits(task: OrchestratorTask, reached: readonly LimitReached[]): boolean {
  return !reached.some((one) => one.limit === 'day' || one.goalId === task.goalId)
}

const GOAL_NAME_MAX = 60

export interface LimitLine {
  key: string
  text: string
}

export function limitLines(
  state: OrchestratorState,
  reached: readonly LimitReached[]
): LimitLine[] {
  return reached.flatMap((one): LimitLine[] => {
    if (one.limit === 'day') return [{ key: 'day', text: t('orchestrator.limits.reachedDay') }]
    const goal = state.goals.find(({ id }) => id === one.goalId)
    return goal
      ? [
          {
            key: goal.id,
            text: t('orchestrator.limits.reachedGoal', { goal: shorten(goal.text, GOAL_NAME_MAX) })
          }
        ]
      : []
  })
}
