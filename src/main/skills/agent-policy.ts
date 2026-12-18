import type { AgentKind, SkillAgentAccess, SkillTarget } from '../../shared/types'
export { visibleSkillTargets } from '../../shared/skill-visibility'
import { within } from '../path-check'

export function skillAccessAllows(mode: SkillAgentAccess, write: boolean): boolean {
  return mode === 'ask' || (mode === 'read' && !write)
}

export function sessionSkillTarget(
  targets: SkillTarget[],
  at: { spaceId: string; projectId: string; vendor: AgentKind },
  target: 'space' | 'project'
): SkillTarget | undefined {
  return targets.find(
    ({ scope, vendor }) =>
      vendor === at.vendor &&
      (target === 'space'
        ? scope.kind === 'space' && scope.spaceId === at.spaceId
        : scope.kind === 'project' && scope.projectId === at.projectId)
  )
}

export function skillDestinationsOverlap(destination: string, other: string): boolean {
  return within(destination, other) || within(other, destination)
}
