import { needsAccountSignIn } from '../../renderer/src/account-health'
import type { AccountHealth } from '../../shared/types'

// A signed-out account keeps the time it was first noticed, however many checks confirm it.
export function withSignedOutSince(
  previous: AccountHealth | undefined,
  next: AccountHealth
): AccountHealth {
  if (!needsAccountSignIn(next)) return { ...next, signedOutSince: undefined }
  const since = needsAccountSignIn(previous) ? previous?.signedOutSince : undefined
  return { ...next, signedOutSince: since ?? next.checkedAt }
}

export function signedInAgain(previous: AccountHealth | undefined, next: AccountHealth): boolean {
  return needsAccountSignIn(previous) && next.state === 'ok'
}
