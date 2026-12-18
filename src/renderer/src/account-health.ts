import type { AccountHealth } from '../../shared/types'

export function needsAccountSignIn(health: AccountHealth | undefined): boolean {
  return health?.state === 'signed-out' || health?.state === 'folder-missing'
}

export function isUnmeteredGrok(vendor: string, health: AccountHealth | undefined): boolean {
  return vendor === 'grok' && !needsAccountSignIn(health)
}
