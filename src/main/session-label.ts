import type { AppState } from '../shared/types'
import { LocalizedError } from '../shared/localized-error'

export function sessionLabel(state: AppState, sessionId: string): string {
  const session = state.sessions.find(({ id }) => id === sessionId)
  const task = state.tasks.find(({ id }) => id === session?.taskId)
  if (!session || !task) throw new LocalizedError('comms.sessionNotFound')
  return `${session.name} · ${task.title}`
}
