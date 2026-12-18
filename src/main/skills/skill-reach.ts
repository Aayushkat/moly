import { agentsThatSee } from '../../shared/skill-visibility'
import type { AgentKind, AppState } from '../../shared/types'
import { pluginsOfSpace } from '../space-plugins'
import { readSkills } from './screen-data'

// For each skill, the agents that see it in the project's space, by the rules Skill manager shows.
export async function agentsSeeingSkills(
  state: AppState,
  projectId: string,
  skills: readonly string[]
): Promise<Map<string, AgentKind[]>> {
  const project = state.projects.find(({ id }) => id === projectId)
  const space = state.spaces.find(({ id }) => id === project?.spaceId)
  if (!space || skills.length === 0) return new Map()
  const [snapshot, plugins] = await Promise.all([readSkills(state), pluginsOfSpace(space)])
  const scopes = {
    scopes: snapshot.scopes,
    packs: snapshot.packs,
    plugins,
    setPlugins: { [space.id]: plugins }
  }
  return new Map(skills.map((skill) => [skill, agentsThatSee(scopes, space, projectId, skill)]))
}
