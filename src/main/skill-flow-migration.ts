import type { AppState } from '../shared/types'

// Spaces once held the skill flow for new sessions. The flow of the space with the most projects,
// among spaces that had one, becomes the single choice in Settings unless one is already stored.
export function migrateSpaceSkillFlow(state: AppState): void {
  if (!state.spaces.some((space) => Object.hasOwn(space, 'skillFlowId'))) return
  const projectCount = (spaceId: string): number =>
    state.projects.filter((project) => project.spaceId === spaceId).length
  let chosen: { flowId: string; projects: number } | null = null
  for (const space of state.spaces) {
    const flowId: unknown = Reflect.get(space, 'skillFlowId')
    if (typeof flowId !== 'string') continue
    const projects = projectCount(space.id)
    if (!chosen || projects > chosen.projects) chosen = { flowId, projects }
  }
  if (!Object.hasOwn(state.settings, 'newSessionSkillFlowId'))
    state.settings.newSessionSkillFlowId = chosen?.flowId ?? null
  for (const space of state.spaces) Reflect.deleteProperty(space, 'skillFlowId')
}
