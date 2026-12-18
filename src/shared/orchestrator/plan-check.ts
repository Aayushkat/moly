import { tEnglish } from '../../renderer/src/strings/t'
import type { WorkItem } from '../types'
import { usedPlanEvents } from './plan'
import type { OrchestratorEvent, OrchestratorState, PlannedTask } from './state'

export type PlanCheckOutcome = 'open' | 'passed' | 'remarks' | 'stopped'

// The plan check of a round is the planner's newest work item unless that is the one it had when the
// plan came in. A remark about something outside the plan does not fail it.
export function planCheckOutcome(
  items: readonly Pick<WorkItem, 'id' | 'steps' | 'fixes'>[],
  priorItem: string | null,
  unattended: boolean
): PlanCheckOutcome {
  const newest = items.at(-1)
  const item = newest?.id === priorItem ? undefined : newest
  if (!item || item.steps.some(({ status }) => status === 'waiting'))
    return unattended ? 'stopped' : 'open'
  return item.fixes === 'none' ? 'passed' : 'remarks'
}

// Remarks go back to the planner once; the plan that fails again, or whose check could not finish,
// waits for the author.
export function planCheckEvents(
  state: OrchestratorState,
  goalId: string,
  outcome: PlanCheckOutcome,
  at: string,
  newId: () => string
): OrchestratorEvent[] {
  const plan = state.goals.find(({ id }) => id === goalId)?.plan
  if (plan?.state !== 'checking') return []
  switch (outcome) {
    case 'open':
      return []
    case 'passed':
      return usedPlanEvents(state, goalId, plan.tasks, at, newId)
    case 'remarks':
      return [
        plan.checkFailed
          ? { type: 'plan-held', at, goalId, why: 'check-failed' }
          : { type: 'plan-check-failed', at, goalId }
      ]
    case 'stopped':
      return [{ type: 'plan-held', at, goalId, why: 'check-stopped' }]
  }
}

// Inside the orchestrator's home worktree, where its planners and their checkers work.
export function planDocumentPath(goalId: string): string {
  return `.moly/plans/${goalId}.md`
}

export function planDocument(goal: string, tasks: readonly PlannedTask[]): string {
  const titles = new Map(tasks.map(({ id, title }) => [id, title]))
  const lines = [tEnglish('orchestrator.agent.planDocument.title', { goal }), '']
  tasks.forEach((task, index) => {
    const after = task.dependsOn.map((id) => titles.get(id) ?? id)
    lines.push(
      tEnglish('orchestrator.agent.planDocument.task', { place: index + 1, title: task.title }),
      '',
      tEnglish('orchestrator.agent.planDocument.outcome', { outcome: task.outcome }),
      tEnglish('orchestrator.agent.planDocument.approach', { approach: task.approach }),
      tEnglish('orchestrator.agent.planDocument.risks', {
        risks: task.risks.length
          ? task.risks.join('; ')
          : tEnglish('orchestrator.agent.planDocument.none')
      }),
      tEnglish('orchestrator.agent.planDocument.complexity', { complexity: task.complexity }),
      ...(task.files
        ? [
            tEnglish('orchestrator.agent.planDocument.files', {
              files: task.files.length
                ? task.files.join(', ')
                : tEnglish('orchestrator.agent.planDocument.none')
            })
          ]
        : []),
      tEnglish('orchestrator.agent.planDocument.after', {
        after: after.length ? after.join(', ') : tEnglish('orchestrator.agent.planDocument.nothing')
      }),
      ''
    )
  })
  return lines.join('\n')
}
