import { CommandRefusal } from '../../shared/localized-error'
import { byId } from '../../shared/by-id'
import type {
  OrchestratorEvent,
  OrchestratorGoal,
  OrchestratorState,
  OrchestratorTask
} from '../../shared/orchestrator/state'
import { t, tEnglish } from '../../renderer/src/strings/t'
import { awaitsNoChangeDecision } from '../../shared/orchestrator/merging'
import type { GoalMove } from '../../shared/orchestrator/goal-move'
import { isGoalHeld } from '../../shared/orchestrator/hold'
import { taskState } from './views'

export interface Reprioritise {
  // A goal id, or a task id for the goal it belongs to.
  goal: string
  urgent?: boolean
  // In queue order, as orchestrator_status lists the goals; 1 is first.
  place?: number
}

// A held task goes on with its goal, never on its own.
export function resumeRefusal(
  task: OrchestratorTask,
  now: Date,
  state: OrchestratorState
): string | null {
  if (task.putAside === 'held') return heldRefusal(task)
  return task.status === 'put-aside' ? null : refusal('resume', task, now, state)
}

// Close as done and Send back act only on a ready task held with nothing to merge.
export function unchangedRefusal(task: OrchestratorTask): string | null {
  return awaitsNoChangeDecision(task)
    ? null
    : t('errors.orchestrator.noChangeNotWaiting', { title: task.title })
}

export function deleteRefusal(
  task: OrchestratorTask,
  now: Date,
  state: OrchestratorState
): string | null {
  if (task.putAside === 'held') return heldRefusal(task)
  return task.status === 'put-aside' ? null : refusal('delete', task, now, state)
}

function heldRefusal(task: OrchestratorTask): string {
  return tEnglish('orchestrator.agent.refused.onHold', { title: task.title })
}

// A stuck task of a held goal stays stuck until the goal is resumed.
export function retryRefusal(
  task: OrchestratorTask,
  now: Date,
  state: OrchestratorState
): string | null {
  if (isGoalHeld(state, task.goalId)) return heldRefusal(task)
  return task.status === 'stuck' || task.status === 'waits-connection'
    ? null
    : refusal('retry', task, now, state)
}

// Only a goal still to do and not yet on hold can be held.
export function holdGoalRefusal(state: OrchestratorState, goalId: string): string | null {
  const goal = state.goals.find(({ id }) => id === goalId)
  if (!goal) return tEnglish('orchestrator.agent.refused.unknownGoal', { id: goalId })
  if (goal.finishedAt || goal.dropped)
    return tEnglish('orchestrator.agent.refused.holdFinished', { id: goalId })
  return goal.heldAt ? tEnglish('orchestrator.agent.refused.alreadyHeld', { id: goalId }) : null
}

export function resumeGoalRefusal(state: OrchestratorState, goalId: string): string | null {
  const goal = state.goals.find(({ id }) => id === goalId)
  if (!goal) return tEnglish('orchestrator.agent.refused.unknownGoal', { id: goalId })
  return goal.heldAt ? null : tEnglish('orchestrator.agent.refused.notHeld', { id: goalId })
}

export function putAsideRefusal(
  task: OrchestratorTask,
  now: Date,
  state: OrchestratorState
): string | null {
  return task.step === 'merged' || task.status === 'put-aside'
    ? refusal('putAside', task, now, state)
    : null
}

export function reprioritiseEvents(
  state: OrchestratorState,
  input: Reprioritise,
  at: string
): OrchestratorEvent[] {
  const goalId = state.goals.some(({ id }) => id === input.goal)
    ? input.goal
    : state.tasks.find(({ id }) => id === input.goal)?.goalId
  if (goalId === undefined)
    throw new CommandRefusal(tEnglish('orchestrator.agent.refused.unknownGoal', { id: input.goal }))
  if (input.urgent === undefined && input.place === undefined)
    throw new CommandRefusal(tEnglish('orchestrator.agent.refused.nothingToChange'))
  const urgent = input.urgent ?? byId(state.goals, goalId, 'goal').urgent
  return [
    ...(input.urgent === undefined
      ? []
      : [{ type: 'goal-urgency-set' as const, at, goalId, urgent: input.urgent }]),
    ...(input.place === undefined
      ? []
      : [
          {
            type: 'goal-moved' as const,
            at,
            goalId,
            index: moveIndex(state.goals, goalId, urgent, input.place)
          }
        ])
  ]
}

// Next is marked urgent only when an urgent goal would still go first.
export function goalMoveEvents(
  state: OrchestratorState,
  goalId: string,
  move: GoalMove,
  at: string
): OrchestratorEvent[] {
  const goal = state.goals.find(({ id }) => id === goalId)
  if (goal === undefined)
    throw new CommandRefusal(tEnglish('orchestrator.agent.refused.unknownGoal', { id: goalId }))
  if (!holdsAPlace(goal))
    throw new CommandRefusal(tEnglish('orchestrator.agent.refused.notInQueue', { id: goalId }))
  const peers = state.goals.filter((other) => other !== goal && holdsAPlace(other))
  return reprioritiseEvents(
    state,
    move === 'next'
      ? {
          goal: goalId,
          place: 1,
          ...(!goal.urgent && peers.some(({ urgent }) => urgent) && { urgent: true })
        }
      : {
          goal: goalId,
          place: peers.length + 1,
          ...(goal.urgent && { urgent: false })
        },
    at
  )
}

function holdsAPlace(goal: OrchestratorGoal): boolean {
  return !goal.finishedAt && !goal.dropped && goal.heldAt === undefined
}

// The queue lists urgent goals first and keeps the stored order within each group, so a goal can
// take only the places of its own group; the result indexes the stored order without the goal.
// Held goals wait outside the queue and hold no place.
function moveIndex(
  goals: OrchestratorGoal[],
  goalId: string,
  urgent: boolean,
  place: number
): number {
  const others = goals.filter(({ id }) => id !== goalId)
  const live = others.filter(holdsAPlace)
  const peers = live.filter((goal) => goal.urgent === urgent)
  const first = urgent ? 1 : live.length - peers.length + 1
  const last = first + peers.length
  if (place < first || place > last)
    throw new CommandRefusal(
      tEnglish('orchestrator.agent.refused.place', { from: first, to: last })
    )
  const before = peers.at(place - first)
  return before === undefined ? others.length : others.indexOf(before)
}

function refusal(
  command: 'putAside' | 'resume' | 'retry' | 'delete',
  task: OrchestratorTask,
  now: Date,
  state: OrchestratorState
): string {
  return tEnglish(`orchestrator.agent.refused.${command}`, {
    title: task.title,
    state: taskState(state, task, now)
  })
}
