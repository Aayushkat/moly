import { t } from '../renderer/src/strings/t'
import type { CliReadErrors, CliVersions, VerifiedCliVersions } from './types'

const VERIFIED_AGENTS = ['claude', 'codex'] as const

// Why a Claude or Codex version could not be read; either one keeps the CLI check from being verified.
export function verifiedReadErrors(readErrors: CliReadErrors): string[] {
  return VERIFIED_AGENTS.flatMap((agent) => readErrors[agent] ?? [])
}

// The Grok version a live check last ran.
export const GROK_CHECKED_VERSION = '1.0.77'

export function grokUncheckedNotice({ grok }: CliVersions): string | null {
  return grok === null || grok === GROK_CHECKED_VERSION
    ? null
    : t('cliCheck.grokUnchecked', { version: grok, checked: GROK_CHECKED_VERSION })
}

export function cliCheckState(
  current: CliVersions,
  verified: VerifiedCliVersions,
  readErrors: CliReadErrors
): 'verified' | 'unverified' {
  return verifiedReadErrors(readErrors).length === 0 &&
    VERIFIED_AGENTS.every((agent) => current[agent] === verified[agent])
    ? 'verified'
    : 'unverified'
}

// Only a version that changed after a check is an update; a first install or a removal is not.
// Closing the notice holds for the versions it was closed on.
export function updatedCli(
  current: CliVersions,
  verified: VerifiedCliVersions,
  closedFor: VerifiedCliVersions | null
): 'claude' | 'codex' | 'both' | null {
  if (closedFor?.claude === current.claude && closedFor.codex === current.codex) return null
  const changed = VERIFIED_AGENTS.filter(
    (agent) =>
      verified[agent] !== null && current[agent] !== null && current[agent] !== verified[agent]
  )
  return changed.length === 2 ? 'both' : (changed[0] ?? null)
}
