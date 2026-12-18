import type { AppState, Session, Task } from '../../shared/types'

// The one rule for whose work items the tools and the watcher act on: a session with a skill flow
// that is not being removed, handed on or archived.
export function flowSession(
  state: AppState,
  sessionId: string
): { session: Session; task: Task } | null {
  const session = state.sessions.find(({ id }) => id === sessionId)
  if (!session?.skillFlow || session.removing || session.supersededBy || session.archivedAt)
    return null
  const task = state.tasks.find(({ id }) => id === session.taskId)
  return task ? { session, task } : null
}
