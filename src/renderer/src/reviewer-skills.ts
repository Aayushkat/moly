import type { OrchestratorSettings } from '../../shared/orchestrator/state'
import { findFlow } from '../../shared/skill-flows'
import { agentsThatSee, type SkillVisibilityScopes } from '../../shared/skill-visibility'
import type { AgentKind, SkillFlow, Space } from '../../shared/types'

export function reviewerGaps({
  skills,
  flows,
  checks,
  agent,
  space,
  projectId
}: {
  skills: SkillVisibilityScopes
  flows: readonly SkillFlow[]
  checks: Pick<OrchestratorSettings, 'planChecks' | 'taskChecks'>
  agent: AgentKind
  space: Pick<Space, 'id' | 'configMode' | 'plugins'>
  projectId: string
}): string[] {
  const checked = [
    findFlow(flows, checks.planChecks, 'plan'),
    findFlow(flows, checks.taskChecks, 'code')
  ]
  const required = new Set(checked.flatMap((flow) => flow?.skills ?? []))
  return [...required].filter(
    (skill) => !agentsThatSee(skills, space, projectId, skill).includes(agent)
  )
}
