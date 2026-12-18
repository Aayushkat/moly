import type { AppState, Project, Space } from '../../shared/types'
import { t } from './strings/t'

export type SettingsScope =
  | { kind: 'project'; project: Project; space: Space }
  | { kind: 'space'; space: Space }
  | { kind: 'general' }

export function settingsScope(
  state: AppState,
  spaceId: string | null,
  projectId: string | null
): SettingsScope {
  const project = state.projects.find((project) => project.id === projectId)
  const projectSpace = project && state.spaces.find((space) => space.id === project.spaceId)
  if (project && projectSpace) return { kind: 'project', project, space: projectSpace }
  const space = state.spaces.find((space) => space.id === spaceId)
  return space ? { kind: 'space', space } : { kind: 'general' }
}

export function settingsTitle(scope: SettingsScope): string {
  if (scope.kind === 'general') return t('settings.general')
  const name = scope.kind === 'project' ? scope.project.name : scope.space.name
  return t('settings.scopeTitle', { name })
}
