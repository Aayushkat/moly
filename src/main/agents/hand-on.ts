import { byId } from '../../shared/by-id'
import type { AppState } from '../../shared/types'
import { dropFailedTurn } from './failed-turn'

// The one place a session is superseded, so a task led by the source is led by its successor and
// the read-only source keeps no failed turn to resend.
export function handOn(draft: AppState, sourceId: string, successorId: string): void {
  dropFailedTurn(draft, sourceId)
  byId(draft.sessions, sourceId, 'session').supersededBy = successorId
  for (const task of draft.tasks)
    if (task.builderSessionId === sourceId) task.builderSessionId = successorId
}
