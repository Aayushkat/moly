import { shorten } from '../shared/latest-sentence'
import { SESSION_NAME_MAX_CHARS } from '../shared/sessions'
import type { AppState, Session } from '../shared/types'
import { t } from '../renderer/src/strings/t'

export function defaultSessionName(state: AppState, taskId: string, exceptId?: string): string {
  const taken = new Set(
    state.sessions
      .filter(({ taskId: id, id: sessionId }) => id === taskId && sessionId !== exceptId)
      .map(({ name }) => name)
  )
  const base = t('session.defaultName')
  if (!taken.has(base)) return base
  for (let n = 1; ; n++) {
    const name = `${base} ${n}`
    if (!taken.has(name)) return name
  }
}

// Cut at a word on whole characters, and short enough in UTF-16 units, after the NFC manualName
// applies, for its limit.
export function forkName(source: string): string {
  const full = t('rewind.forkName', { name: source }).normalize('NFC')
  for (let max = SESSION_NAME_MAX_CHARS; ; max--) {
    const name = shorten(full, max)
    if (name.length <= SESSION_NAME_MAX_CHARS) return name
  }
}

// An empty name gives the session its default name back, as if it had never been renamed.
export function manualName(
  state: AppState,
  session: Session,
  name: string
): Pick<Session, 'name' | 'nameSetByHand'> {
  const trimmed = name.normalize('NFC').replace(/\s+/g, ' ').trim()
  if (!trimmed)
    return { name: defaultSessionName(state, session.taskId, session.id), nameSetByHand: false }
  if (trimmed.length > SESSION_NAME_MAX_CHARS)
    throw new Error(t('session.nameTooLong', { max: SESSION_NAME_MAX_CHARS }))
  if (/[\p{Cc}\p{Bidi_Control}]/u.test(trimmed)) throw new Error(t('session.nameUnreadable'))
  return { name: trimmed, nameSetByHand: true }
}
