import { byId } from '../../shared/by-id'
import type { AppState, PendingPrompt } from '../../shared/types'

// A session's 'failed' prompts exist only while its failedTurn is set, so both go together.
export function takeFailedTurn(state: AppState, sessionId: string): PendingPrompt[] {
  byId(state.sessions, sessionId, 'session').failedTurn = null
  const failed: PendingPrompt[] = []
  const rest: PendingPrompt[] = []
  for (const prompt of state.pendingPrompts)
    (prompt.sessionId === sessionId && prompt.status === 'failed' ? failed : rest).push(prompt)
  state.pendingPrompts = rest
  return failed
}

export function dropFailedTurn(state: AppState, sessionId: string): void {
  takeFailedTurn(state, sessionId)
}
