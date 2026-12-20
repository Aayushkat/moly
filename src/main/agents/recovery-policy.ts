import type { AgentKind, FailedTurnAction, Session, TurnOrigin } from '../../shared/types'
import type { TurnErrorKind } from '../limits/live-event'

export function mayContinue(session: Session, held: boolean): boolean {
  return (
    !held &&
    !session.continuationBlocked &&
    !session.recoveryExhausted &&
    !session.pausedUntil &&
    !session.limitHit &&
    !session.removing &&
    !session.archivedAt &&
    !session.supersededBy
  )
}

const FAST_RETRY_DELAYS = [1000, 3000, 9000]

export function waitsForConnection(attempts: number, connection: boolean): boolean {
  return connection && attempts > FAST_RETRY_DELAYS.length
}

export function retryDelay(attempts: number, connection: boolean): number | null {
  return (
    FAST_RETRY_DELAYS[attempts] ??
    (connection ? Math.min(30_000 * 2 ** (attempts - FAST_RETRY_DELAYS.length), 300_000) : null)
  )
}

export function shouldRetry(
  kind: TurnErrorKind,
  hasWork: boolean,
  interrupted: boolean,
  recovering: boolean
): boolean {
  return (
    (hasWork || recovering) &&
    (kind === 'connection' || (kind === 'other' && (interrupted || recovering)))
  )
}

// A compact or handoff turn settles its own waiter, so only an ordinary Claude prompt waits for
// sign-in.
export function holdsForSignIn(
  agent: AgentKind,
  kind: TurnErrorKind,
  origins: readonly TurnOrigin[]
): boolean {
  return (
    agent === 'claude' &&
    kind === 'auth' &&
    !origins.some((origin) => origin === 'compact' || origin === 'handoff')
  )
}

export const RECOVERY_STABLE_MS = 5 * 60_000

export function attemptsAfterStability(
  attempts: number,
  stableSince: number | null,
  now: number
): number {
  return stableSince !== null && now - stableSince >= RECOVERY_STABLE_MS ? 0 : attempts
}

// A compact, handoff or handover turn settles through its own fallback or saved handover, so it
// leaves nothing to resend.
export function failedTurnAction({
  received,
  origins
}: {
  received: boolean
  origins: readonly TurnOrigin[]
}): FailedTurnAction | null {
  if (
    origins.some((origin) => origin === 'compact' || origin === 'handoff' || origin === 'handover')
  )
    return null
  return received ? 'continue' : 'resend'
}
