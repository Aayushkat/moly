import type { MolyEvent } from './types'

// A session keeps the error it last stopped with until its next turn starts, so the error card
// survives the restart that opening the session does. Main and the renderer both apply this.
export function sessionErrorsAfter(
  errors: Record<string, string>,
  event: Extract<MolyEvent, { type: 'session-status' }>
): Record<string, string> {
  const next = { ...errors }
  if (event.error !== undefined) next[event.sessionId] = event.error
  else if (event.status === 'running') delete next[event.sessionId]
  return next
}
