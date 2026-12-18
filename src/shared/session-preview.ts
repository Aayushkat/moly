import { isLiveSession } from './sessions'
import type { AppState } from './types'

export function previewSessionIds(state: AppState): Set<string> {
  const tasks = new Set(state.tasks.map(({ id }) => id))
  return new Set(
    state.sessions
      .filter((session) => tasks.has(session.taskId) && isLiveSession(session))
      .map(({ id }) => id)
  )
}
