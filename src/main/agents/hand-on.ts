import { byId } from '../../shared/by-id'
import type { AppState } from '../../shared/types'

// The one place a session is superseded, so a task led by the source is led by its successor.
export function handOn(draft: AppState, sourceId: string, successorId: string): void {
  byId(draft.sessions, sourceId, 'session').supersededBy = successorId
  for (const task of draft.tasks)
    if (task.builderSessionId === sourceId) task.builderSessionId = successorId
}
