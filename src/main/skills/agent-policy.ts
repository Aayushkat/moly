import type { AgentKind, SkillAgentAccess, SkillTarget, Space } from '../../shared/types'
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

export function visibleSkillTargets(
  targets: SkillTarget[],
  space: Pick<Space, 'id' | 'configMode'>,
  projectId: string
): SkillTarget[] {
  return targets.filter(
    ({ scope }) =>
      (scope.kind === 'space' && scope.spaceId === space.id) ||
      (scope.kind === 'project' && scope.projectId === projectId) ||
      (scope.kind === 'base' && space.configMode === 'shared')
  )
}

export function skillDestinationsOverlap(destination: string, other: string): boolean {
  return within(destination, other) || within(other, destination)
}
