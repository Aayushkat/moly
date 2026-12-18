import { GOAL_COUNTERS, GOAL_STATUSES, hasGoalControls } from '../../shared/goal'
import type { AgentKind, GoalAction, GoalSnapshot } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { airMeta, asRecord } from './air'

// The goal a session_info_update reports: null when it was cleared, undefined when the update
// carries no goal or one this build cannot read.
export function goalSnapshotOf(meta: unknown): GoalSnapshot | null | undefined {
  const air = airMeta(meta)
  if (!air || !Object.hasOwn(air, 'goal')) return undefined
  if (air.goal === null) return null
  const goal = asRecord(air.goal)
  const status = GOAL_STATUSES.find((known) => known === goal?.status)
  if (typeof goal?.objective !== 'string' || goal.objective === '' || !status) return undefined
  const snapshot: GoalSnapshot = { objective: goal.objective, status }
  for (const key of GOAL_COUNTERS) {
    const value = goal[key]
    if (typeof value === 'number' && Number.isFinite(value)) snapshot[key] = value
  }
  return snapshot
}

// An objective that is one of these would run the subcommand instead of setting a goal.
const SUBCOMMANDS = ['clear', 'pause', 'resume']

// The /goal prompt a goal action sends through the queue; null for Codex's Remove, which is the
// clear RPC.
export function goalPrompt(agent: AgentKind, action: GoalAction): string | null {
  switch (action.type) {
    case 'set': {
      const objective = action.objective.trim()
      if (!objective) throw new Error(t('errors.goalEmpty'))
      if (SUBCOMMANDS.includes(objective.toLowerCase())) {
        throw new Error(t('errors.goalReserved', { objective }))
      }
      return `/goal ${objective}`
    }
    case 'clear':
      return hasGoalControls(agent) ? null : '/goal clear'
    case 'pause':
    case 'resume':
      if (!hasGoalControls(agent)) throw new Error(t('errors.goalUnsupported'))
      return `/goal ${action.type}`
  }
}
