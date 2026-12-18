import type { Session } from '../../shared/types'

// Default-login sessions of one vendor share ~/.claude or ~/.codex, so they share a key too.
export function accountKey(session: Session): string {
  return session.accountId ?? `default:${session.agent}`
}
