import type { OrchestratorGoal, OrchestratorState, OrchestratorTask } from './state'

export type HeldGoal = OrchestratorGoal & { heldAt: string }

export function heldGoalIds(state: OrchestratorState): Set<string> {
  return new Set(state.goals.filter(({ heldAt }) => heldAt !== undefined).map(({ id }) => id))
}

export function isGoalHeld(state: OrchestratorState, goalId: string): boolean {
  return state.goals.some(({ id, heldAt }) => id === goalId && heldAt !== undefined)
}

// What the author sees on hold: a dropped goal keeps its heldAt but has left the queue.
export function isOnHold(goal: OrchestratorGoal): goal is HeldGoal {
  return goal.heldAt !== undefined && !goal.dropped
}

export function onHoldGoalIds(state: OrchestratorState): Set<string> {
  return new Set(state.goals.filter(isOnHold).map(({ id }) => id))
}

// A task held with its goal, once the goal is resumed, waits for a free slot to go on.
// heldGoals: heldGoalIds.
export function waitsForSlot(
  { status, putAside, goalId }: OrchestratorTask,
  heldGoals: ReadonlySet<string>
): boolean {
  return status === 'put-aside' && putAside === 'held' && !heldGoals.has(goalId)
}
