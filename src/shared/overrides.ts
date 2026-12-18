import {
  IDENTITY_FIELDS,
  type AppState,
  type Identity,
  type Project,
  type Space,
  type SpaceIdentity
} from './types'

export function setOverrides(source: Partial<Identity>): Partial<Identity> {
  return Object.fromEntries(
    IDENTITY_FIELDS.filter(
      (key) => source[key] != null && (!Array.isArray(source[key]) || source[key].length > 0)
    ).map((key) => [key, source[key]])
  )
}

export function resolveIdentity(space: Space, project: Project): SpaceIdentity {
  return { ...space.identity, ...setOverrides(project.overrides) }
}

export function hasGrokAccount(space?: Space, project?: Project): boolean {
  return (
    space !== undefined &&
    project !== undefined &&
    resolveIdentity(space, project).grokAccountId !== null
  )
}

export function clearAccountAssignments(state: AppState, id: string): void {
  for (const space of state.spaces) {
    if (space.identity.linearAccountId === id) space.identity.linearAccountId = null
    if (space.identity.jiraAccountId === id) space.identity.jiraAccountId = null
    if (space.identity.higgsfieldAccountId === id) space.identity.higgsfieldAccountId = null
  }
  for (const identity of [
    ...state.spaces.map((space) => space.identity),
    ...state.projects.map((project) => project.overrides)
  ]) {
    if (identity.claudeAccountIds)
      identity.claudeAccountIds = identity.claudeAccountIds.filter((other) => other !== id)
    if (identity.codexAccountIds)
      identity.codexAccountIds = identity.codexAccountIds.filter((other) => other !== id)
    if (identity.grokAccountId === id) identity.grokAccountId = null
    if (identity.githubAccountId === id) identity.githubAccountId = null
  }
}
