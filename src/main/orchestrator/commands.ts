import { byId } from '../../shared/by-id'
import type {
  OrchestratorEvent,
  OrchestratorGoal,
  OrchestratorState,
  OrchestratorTask
} from '../../shared/orchestrator/state'
import { t, tEnglish } from '../../renderer/src/strings/t'
import { awaitsNoChangeDecision } from '../../shared/orchestrator/merging'
import { taskState } from './views'

export interface Reprioritise {
  // A goal id, or a task id for the goal it belongs to.
  goal: string
  urgent?: boolean
  // In queue order, as orchestrator_status lists the goals; 1 is first.
  place?: number
}

export function resumeRefusal(
  task: OrchestratorTask,
  state: OrchestratorState,
  now: Date
): string | null {
  return task.status === 'put-aside' ? null : refusal('resume', task, state, now)
}

// Close as done and Send back act only on a ready task held with nothing to merge.
export function unchangedRefusal(task: OrchestratorTask): string | null {
  return awaitsNoChangeDecision(task)
    ? null
    : t('errors.orchestrator.noChangeNotWaiting', { title: task.title })
}

export function deleteRefusal(
  task: OrchestratorTask,
  state: OrchestratorState,
  now: Date
): string | null {
  return task.status === 'put-aside' ? null : refusal('delete', task, state, now)
}

export function retryRefusal(
  task: OrchestratorTask,
  state: OrchestratorState,
  now: Date
): string | null {
  return task.status === 'stuck' || task.status === 'waits-connection'
    ? null
    : refusal('retry', task, state, now)
}

export function putAsideRefusal(
  task: OrchestratorTask,
  state: OrchestratorState,
  now: Date
): string | null {
  return task.step === 'merged' || task.status === 'put-aside'
    ? refusal('putAside', task, state, now)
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
    throw new Error(tEnglish('orchestrator.agent.refused.unknownGoal', { id: input.goal }))
  if (input.urgent === undefined && input.place === undefined)
    throw new Error(tEnglish('orchestrator.agent.refused.nothingToChange'))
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

// The queue lists urgent goals first and keeps the stored order within each group, so a goal can
// take only the places of its own group; the result indexes the stored order without the goal.
function moveIndex(
  goals: OrchestratorGoal[],
  goalId: string,
  urgent: boolean,
  place: number
): number {
  const others = goals.filter(({ id }) => id !== goalId)
  const live = others.filter((goal) => !goal.finishedAt && !goal.dropped)
  const peers = live.filter((goal) => goal.urgent === urgent)
  const first = urgent ? 1 : live.length - peers.length + 1
  const last = first + peers.length
  if (place < first || place > last)
    throw new Error(tEnglish('orchestrator.agent.refused.place', { from: first, to: last }))
  const before = peers.at(place - first)
  return before === undefined ? others.length : others.indexOf(before)
}

function refusal(
  command: 'putAside' | 'resume' | 'retry' | 'delete',
  task: OrchestratorTask,
  state: OrchestratorState,
  now: Date
): string {
  return tEnglish(`orchestrator.agent.refused.${command}`, {
    title: task.title,
    state: taskState(task, state, now)
  })
}
