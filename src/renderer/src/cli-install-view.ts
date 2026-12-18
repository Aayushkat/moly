import type { Platform } from '../../shared/platform'
import type { AccountKind, AgentKind, CliCheck, CliInstallEvent } from '../../shared/types'
import { t, tAround } from './strings/t'

export type CliStatus =
  | { kind: 'unknown' }
  | { kind: 'version'; version: string }
  | { kind: 'unreadable'; reason: string }
  | { kind: 'missing'; installable: boolean }
  | { kind: 'installing' }
  | { kind: 'failed'; reason: string; output: string; folders: string[] }

/**
 * Whether Install can fix an agent that failed to start: on Windows, with its CLI not found at the
 * last read. A CLI that was found, old or unreadable, failed for another reason.
 */
export function installFixesStart(
  agent: AgentKind,
  check: CliCheck | null,
  platform: Platform
): boolean {
  const status = cliStatus(agent, check, undefined, platform)
  return status.kind === 'missing' && status.installable
}

/** Whether Install can fix a sign-in main refused: the refusal says the agent's CLI was not found. */
export function installFixesSignIn(
  kind: AccountKind,
  refusal: string,
  check: CliCheck | null,
  platform: Platform
): kind is AgentKind {
  return (
    kind !== 'github' && saysNotFound(kind, refusal) && installFixesStart(kind, check, platform)
  )
}

function saysNotFound(agent: AgentKind, message: string): boolean {
  if (message === t('errors.notFoundOnPath', { bin: agent })) return true
  const [before, between, after] = tAround('errors.notFoundInFolders', ['bin', 'folders'])
  return message.startsWith(before + agent + between) && message.endsWith(after)
}

/**
 * What one agent's CLI line says. A CLI that is found but gives no version shows why instead of
 * Install, since installing again is not known to fix it. Only Windows offers Install.
 */
export function cliStatus(
  agent: AgentKind,
  check: CliCheck | null,
  install: CliInstallEvent | undefined,
  platform: Platform
): CliStatus {
  if (install?.state === 'installing') return { kind: 'installing' }
  // A finished install has already sent the cli-check that read its version.
  const version = check?.current[agent] ?? null
  if (version !== null) return { kind: 'version', version }
  if (install?.state === 'failed') {
    const { reason, output, folders } = install
    return { kind: 'failed', reason, output, folders }
  }
  if (check === null) return { kind: 'unknown' }
  const readError = check.readErrors[agent]
  if (readError !== null) return { kind: 'unreadable', reason: readError }
  return { kind: 'missing', installable: platform === 'windows' }
}
