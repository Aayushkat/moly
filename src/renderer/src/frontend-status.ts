import type { AppState, Session } from '../../shared/types'
import type { GlyphState } from './glyphs'
import { t } from './strings/t'

export interface FrontendStatus {
  glyph: GlyphState
  parts: string[]
}

export function frontendStatus(state: AppState, session: Session): FrontendStatus {
  if (session.status === 'running') {
    const queued = state.pendingPrompts.filter(
      (prompt) => prompt.sessionId === session.id && prompt.status === 'queued'
    ).length
    return {
      glyph: 'running',
      parts: [
        t('status.running'),
        ...(queued > 0 ? [t('frontend.queuedCount', { count: queued })] : [])
      ]
    }
  }
  if (session.status === 'queued') {
    if (session.waitingForConnection)
      return { glyph: 'queued', parts: [t('chat.waitingForConnection')] }
    // Main waits on the task's write holders, which are its running turns.
    const blocker = state.sessions.find(
      (other) =>
        other.taskId === session.taskId && other.id !== session.id && other.status === 'running'
    )
    return {
      glyph: 'queued',
      parts: [
        t('status.queued'),
        ...(blocker ? [t('writes.waiting', { label: blocker.name })] : [])
      ]
    }
  }
  const glyph = session.status === 'error' ? 'error' : 'idle'
  return { glyph, parts: [t(`status.${glyph}`)] }
}
