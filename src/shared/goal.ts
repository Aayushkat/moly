import type { AgentKind } from './types'

export const GOAL_STATUSES = ['active', 'paused', 'blocked', 'limited', 'complete'] as const

export type GoalStatus = (typeof GOAL_STATUSES)[number]

export const GOAL_COUNTERS = ['iterations', 'tokensUsed', 'timeUsedSeconds'] as const

// Only Codex reports a goal's status, pauses and resumes it, and clears it by RPC. Claude's /goal
// reads "pause" as an objective.
export function hasGoalControls(agent: AgentKind): boolean {
  return agent === 'codex'
}

export function goalToggle(agent: AgentKind, status: GoalStatus): 'pause' | 'resume' | null {
  if (!hasGoalControls(agent)) return null
  if (status === 'active') return 'pause'
  return status === 'paused' ? 'resume' : null
}
