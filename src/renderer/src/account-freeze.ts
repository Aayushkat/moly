import { frozenIn } from '../../shared/account-freeze'
import { isLiveSession, projectOfSession } from '../../shared/sessions'
import { remainingPct } from '../../shared/start-accounts'
import type { AiAccount, AppState, LimitSnapshot, Session } from '../../shared/types'
import { alternateAccounts, limitReached, ownWindows } from './limits'

export function weeklyResetOf(snapshot: LimitSnapshot | undefined, now: number): string | null {
  const resetsAt = snapshot?.weekly?.resetsAt
  return resetsAt && Date.parse(resetsAt) > now ? resetsAt : null
}

// spaceId null means every space.
export function liveSessionsOn(
  state: AppState,
  account: AiAccount,
  spaceId: string | null
): Session[] {
  return state.sessions.filter(
    (session) =>
      session.accountId === account.id &&
      session.agent === account.vendor &&
      isLiveSession(session) &&
      (spaceId === null || projectOfSession(state, session)?.spaceId === spaceId)
  )
}

export interface MoveTarget {
  account: AiAccount
  sessions: Session[]
  remaining: number | null
}

// Targets are ordered by most left; each lists the sessions whose space can use it.
export function moveTargets(
  state: AppState,
  limits: LimitSnapshot[],
  sessions: Session[],
  now: number
): MoveTarget[] {
  const targets = new Map<string, MoveTarget>()
  for (const session of sessions) {
    const space = state.spaces.find(({ id }) => id === projectOfSession(state, session)?.spaceId)
    if (!space) continue
    for (const account of alternateAccounts(state, space, session)) {
      const snapshot = limits.find(({ accountId }) => accountId === account.id)
      if (frozenIn(account, space.id, now) || limitReached(ownWindows(snapshot, account.vendor)))
        continue
      const target = targets.get(account.id) ?? {
        account,
        sessions: [],
        remaining: remainingPct(snapshot, now)
      }
      target.sessions.push(session)
      targets.set(account.id, target)
    }
  }
  return [...targets.values()].sort((a, b) => (b.remaining ?? -1) - (a.remaining ?? -1))
}
