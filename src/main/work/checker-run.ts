import type { Run } from '../../shared/orchestrator/builders'
import type { AgentKind } from '../../shared/types'

// The agent, model and effort a check runs on; null when no agent here sees the skill it needs.
export function checkerRun({
  whoReviews,
  builder,
  startable,
  seeing
}: {
  // The orchestrator's "Who reviews" run; null outside the orchestrator.
  whoReviews: Run | null
  builder: AgentKind
  startable: readonly AgentKind[]
  // The agents that see the step's skill; null when the step needs none.
  seeing: readonly AgentKind[] | null
}): Run | null {
  const fits = (agent: AgentKind): boolean =>
    startable.includes(agent) && (seeing === null || seeing.includes(agent))
  if (whoReviews && fits(whoReviews.agent)) return whoReviews
  const agent = (['claude', builder, ...startable] as const).find(fits)
  return agent ? { agent, model: null, effort: null } : null
}
