export type UpdateDecision = 'off' | 'unsupported' | 'current' | 'wait' | 'update'

/** `unreported`: the channel has no way to ask, so only running its update tells. A failed lookup is neither. */
export type LatestVersion = { kind: 'known'; version: string } | { kind: 'unreported' }

export interface UpdateFacts {
  enabled: boolean
  updatable: boolean
  installed: string
  latest: LatestVersion
  minimum: string
  busy: boolean
}

export function decideUpdate(facts: UpdateFacts): UpdateDecision {
  const { enabled, updatable, installed, latest, minimum, busy } = facts
  if (!enabled) return 'off'
  if (!updatable) return 'unsupported'
  if (latest.kind === 'known' && compareVersions(installed, latest.version) >= 0) {
    // A channel that offers nothing newer cannot lift an install Moly refuses to start.
    return compareVersions(installed, minimum) >= 0 ? 'current' : 'unsupported'
  }
  return busy ? 'wait' : 'update'
}

/** Both are x.y.z. */
export function compareVersions(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true })
}

export const CHECK_INTERVAL_MS = 24 * 60 * 60_000

/** A CLI is checked again once its last check is a day old; never checked, or an unreadable time, means now. */
export function checkDue(checkedAt: string | null, now: number): boolean {
  return checkedAt === null || !(now - Date.parse(checkedAt) < CHECK_INTERVAL_MS)
}
