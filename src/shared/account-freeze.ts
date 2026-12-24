import type { AccountFreeze, AiAccount, AppState } from './types'

type Freezable = Pick<AiAccount, 'freeze'>

export function activeFreeze(account: Freezable | undefined, now: number): AccountFreeze | null {
  const freeze = account?.freeze
  if (!freeze) return null
  return freeze.until === null || Date.parse(freeze.until) > now ? freeze : null
}

// spaceId null asks outside any space, where only a freeze made for every space counts.
export function frozenIn(
  account: Freezable | undefined,
  spaceId: string | null,
  now: number
): boolean {
  const freeze = activeFreeze(account, now)
  return freeze !== null && (freeze.spaceId === null || freeze.spaceId === spaceId)
}

export function frozenEverywhere(account: Freezable | undefined, now: number): boolean {
  return activeFreeze(account, now)?.spaceId === null
}

export function isAccountFrozen(
  state: Pick<AppState, 'aiAccounts'>,
  accountId: string,
  spaceId: string | null,
  now: number
): boolean {
  return frozenIn(
    state.aiAccounts.find(({ id }) => id === accountId),
    spaceId,
    now
  )
}

export function expiredFreezeIds(accounts: AiAccount[], now: number): string[] {
  return accounts.filter((a) => a.freeze && activeFreeze(a, now) === null).map(({ id }) => id)
}

export function nextFreezeExpiry(accounts: AiAccount[], now: number): number | null {
  const times = accounts.flatMap(({ freeze }) =>
    freeze?.until != null && Date.parse(freeze.until) > now ? [Date.parse(freeze.until)] : []
  )
  return times.length ? Math.min(...times) : null
}
