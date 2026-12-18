import { byId } from '../shared/by-id'
import type { AppState, Session } from '../shared/types'

export function sessionsInSpace(state: AppState, spaceId: string): Session[] {
  byId(state.spaces, spaceId, 'space')
  const projects = new Set(
    state.projects.filter((project) => project.spaceId === spaceId).map(({ id }) => id)
  )
  const tasks = new Set(
    state.tasks.filter((task) => projects.has(task.projectId)).map(({ id }) => id)
  )
  return state.sessions.filter((session) => tasks.has(session.taskId))
}
