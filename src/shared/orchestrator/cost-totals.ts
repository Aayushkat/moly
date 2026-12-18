import { dayOf, weekStart } from '../day'
import type { SessionCost } from '../types'
import { sessionsCost, taskSpend, type SessionSpendRow } from './spend'
import type { OrchestratorState } from './state'

export interface TicketCost {
  taskId: string
  title: string
  // Null when the agent reported no dollars; that is not zero.
  usd: number | null
  // Null when the agent reported no token counts; that is not zero.
  tokens: number | null
  model: string | null
}

export interface GoalCost {
  goalId: string
  text: string
  usd: number
  todayUsd: number
  tickets: TicketCost[]
}

export interface CostTotals {
  goals: GoalCost[]
  todayUsd: number
  weekUsd: number
  allTimeUsd: number
}

interface Row extends TicketCost {
  goalId: string
  today: number
  week: number
}

function tokenTotal(cost: SessionCost | null): number | null {
  const tokens = cost?.tokens
  return tokens ? tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite : null
}

const total = (amounts: number[]): number => amounts.reduce((sum, one) => sum + one, 0)

// Spend is kept per day only for today, so a task not yet in main counts toward the week by
// what it spent today; one that reached main this week counts by its whole cost.
export function costTotals(
  state: OrchestratorState,
  sessions: readonly SessionSpendRow[],
  now: number
): CostTotals {
  const day = dayOf(new Date(now))
  const since = weekStart(now)
  const rows = state.tasks.flatMap((task): Row[] => {
    const cost = task.cost ?? sessionsCost(sessions, task.molyTaskId, day)
    if (!cost) return []
    const spend = taskSpend(task, sessions, day)
    const mergedThisWeek = task.mergedAt !== undefined && Date.parse(task.mergedAt) >= since
    return [
      {
        goalId: task.goalId,
        taskId: task.id,
        title: task.title,
        usd: cost.usd ?? null,
        tokens: tokenTotal(cost),
        model: cost.model ?? null,
        today: spend.today,
        week: mergedThisWeek ? spend.total : spend.today
      }
    ]
  })
  const goals = state.goals.map((goal): GoalCost => {
    const tickets = rows.filter((row) => row.goalId === goal.id)
    return {
      goalId: goal.id,
      text: goal.text,
      usd: total(tickets.map((row) => row.usd ?? 0)),
      todayUsd: total(tickets.map((row) => row.today)),
      tickets
    }
  })
  return {
    goals,
    todayUsd: total(rows.map((row) => row.today)),
    weekUsd: total(rows.map((row) => row.week)),
    allTimeUsd: total(rows.map((row) => row.usd ?? 0))
  }
}
