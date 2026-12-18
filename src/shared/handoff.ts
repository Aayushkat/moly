import { hasGrokAccount } from './overrides'
import { AGENT_KINDS, type AppState, type Session, type Vendor } from './types'

export function handoffTargets(state: AppState, session: Session): Vendor[] {
  const task = state.tasks.find(({ id }) => id === session.taskId)
  const project = state.projects.find(({ id }) => id === task?.projectId)
  const space = state.spaces.find(({ id }) => id === project?.spaceId)
  const grokAvailable = hasGrokAccount(space, project)
  return AGENT_KINDS.filter(
    (agent) => agent !== session.agent && (agent !== 'grok' || grokAvailable)
  )
}
