import { t, tEnglish } from '../../renderer/src/strings/t'
import { byId } from '../by-id'
import { levelFor, runOf, type Run, type WhoBuilds } from './builders'
import type {
  OrchestratorEvent,
  OrchestratorState,
  PlanSummary,
  PlannedTask,
  ProposedTask
} from './state'
import { planStops, stopEvent } from './stop-rules'

// A task as the planner gives it; after names the tasks it waits on by the planner's own ids.
export interface DraftTask {
  id: string
  title: string
  outcome: string
  approach: string
  risks: string[]
  complexity: number
  files?: string[]
  after: string[]
}

// The author's change to a task of a plan that waits for Approve.
export type PlanEdit =
  | { goalId: string; taskId: string; dropped: boolean }
  | { goalId: string; taskId: string; builder: Run }

export function planEditEvent(edit: PlanEdit, at: string): OrchestratorEvent {
  return 'builder' in edit
    ? { type: 'plan-task-builder-set', at, ...edit }
    : { type: 'plan-task-dropped', at, ...edit }
}

// The plan in an order where every task comes after the tasks it waits on, the planner's order
// otherwise; or what keeps it from being used.
export function checkPlan(
  tasks: readonly DraftTask[]
): { ordered: DraftTask[] } | { problems: string[] } {
  const ids = new Set<string>()
  const problems: string[] = []
  for (const { id } of tasks) {
    if (ids.has(id)) problems.push(tEnglish('orchestrator.agent.planner.refused.repeated', { id }))
    ids.add(id)
  }
  for (const task of tasks)
    for (const id of task.after)
      if (!ids.has(id))
        problems.push(tEnglish('orchestrator.agent.planner.refused.unknown', { task: task.id, id }))
  if (problems.length) return { problems }
  const ordered: DraftTask[] = []
  const placed = new Set<string>()
  for (;;) {
    const next = tasks.find(
      (task) => !placed.has(task.id) && task.after.every((id) => placed.has(id))
    )
    if (!next) break
    ordered.push(next)
    placed.add(next.id)
  }
  if (ordered.length === tasks.length) return { ordered }
  const circle = circleIn(tasks.filter(({ id }) => !placed.has(id)))
  return {
    problems: [tEnglish('orchestrator.agent.planner.refused.circle', { tasks: circle.join(' → ') })]
  }
}

// Tasks left unplaced all wait on one another somewhere, so following the first unplaced task each
// waits on comes back to a task already on the path.
function circleIn(unplaced: readonly DraftTask[]): string[] {
  const after = new Map(unplaced.map((task) => [task.id, task.after]))
  const path: string[] = []
  let id = unplaced[0].id
  while (!path.includes(id)) {
    path.push(id)
    id = (after.get(id) ?? []).find((next) => after.has(next)) ?? id
  }
  return [...path.slice(path.indexOf(id)), id]
}

// The engine's tasks for a plan that passed its check: ids of their own, builders by the rule.
export function plannedTasks(
  ordered: readonly DraftTask[],
  rule: WhoBuilds,
  newId: () => string
): PlannedTask[] {
  const ids: Record<string, string> = Object.fromEntries(ordered.map(({ id }) => [id, newId()]))
  return ordered.map(({ id, after, ...plan }) => ({
    ...plan,
    id: ids[id],
    dependsOn: after.map((before) => ids[before]),
    builder: runOf(levelFor(plan.complexity, rule.levels))
  }))
}

// In Ask me a plan waits for the author's Approve. On full autopilot it is checked first when its
// planner has the plan check, and used at once otherwise.
export function planEvents(
  state: OrchestratorState,
  goalId: string,
  tasks: PlannedTask[],
  {
    checked,
    summary,
    at,
    newId
  }: {
    checked: false | { priorItem: string | null }
    summary: PlanSummary
    at: string
    newId: () => string
  }
): OrchestratorEvent[] {
  if (state.settings.autopilot === 'ask-me')
    return [{ type: 'plan-proposed', at, goalId, tasks, plainSummary: summary }]
  if (checked)
    return [
      {
        type: 'plan-checking',
        at,
        goalId,
        tasks,
        priorItem: checked.priorItem,
        plainSummary: summary
      }
    ]
  return usedPlanEvents(state, goalId, tasks, at, newId, summary)
}

// Autopilot uses a plan the author has not seen: a task that does what the author wants to be
// asked about first waits for them, and the others start.
export function usedPlanEvents(
  state: OrchestratorState,
  goalId: string,
  tasks: PlannedTask[],
  at: string,
  newId: () => string,
  summary?: PlanSummary
): OrchestratorEvent[] {
  return [
    { type: 'tasks-planned', at, goalId, tasks, plainSummary: summary },
    ...tasks.flatMap((task): OrchestratorEvent[] => {
      const matches = planStops(task, state.settings.alwaysAskBefore)
      return matches.length ? [stopEvent('plan', task.id, matches, at, newId())] : []
    })
  ]
}

export function approveEvent(
  state: OrchestratorState,
  goalId: string,
  at: string
): OrchestratorEvent {
  const { plan } = byId(state.goals, goalId, 'goal')
  if (plan.state !== 'proposed')
    throw new Error(t('errors.orchestrator.noProposal', { id: goalId }))
  const tasks = approvedTasks(plan.tasks)
  if (!tasks.length) throw new Error(t('orchestrator.plan.allDropped'))
  return { type: 'tasks-planned', at, goalId, tasks }
}

// On the switch to full autopilot every plan that waits for Approve is used as autopilot uses a
// plan, unless the author dropped all of its tasks or the plan is held for the author.
export function releasedPlans(
  state: OrchestratorState,
  at: string,
  newId: () => string
): OrchestratorEvent[] {
  return state.goals.flatMap(({ id, plan }) => {
    if (plan.state !== 'proposed' || plan.held) return []
    const tasks = approvedTasks(plan.tasks)
    return tasks.length ? usedPlanEvents(state, id, tasks, at, newId) : []
  })
}

// A dropped task leaves the plan, and a task that waited on it waits on what it waited on.
export function approvedTasks(proposal: readonly ProposedTask[]): PlannedTask[] {
  const dropped = new Map(
    proposal.filter((task) => task.dropped).map((task) => [task.id, task.dependsOn])
  )
  const kept = (ids: readonly string[]): string[] =>
    ids.flatMap((id) => {
      const before = dropped.get(id)
      return before ? kept(before) : [id]
    })
  return proposal
    .filter((task) => !task.dropped)
    .map((task) => ({
      id: task.id,
      title: task.title,
      dependsOn: [...new Set(kept(task.dependsOn))],
      outcome: task.outcome,
      approach: task.approach,
      risks: task.risks,
      complexity: task.complexity,
      files: task.files,
      builder: task.builder
    }))
}
