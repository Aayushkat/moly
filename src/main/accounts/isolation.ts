import { posix, win32 } from 'node:path'
import type { IsolationTarget } from '../../shared/isolation'
import type { Platform } from '../../shared/platform'
import type { AppState, SpaceIdentity } from '../../shared/types'
import { claudeRulePath, pathSpellings } from './rule-path'
import {
  WINDOWS_CREDENTIAL_TEXT,
  WINDOWS_CREDENTIAL_TOOLS,
  windowsCredentialFolders,
  type WindowsCredentialPlaces
} from './windows-credentials'

/** The real home and, on Windows, where credentials and Moly's vault live. */
export type IsolationPlaces = { home: string; xdgConfigHome: string | undefined } & (
  { platform: 'mac' } | ({ platform: 'windows' } & WindowsCredentialPlaces)
)

// One ordered list: Claude's rules are rendered in this order and feed its launch key, so
// reordering targets restarts every Claude session once.
export function isolationTargets(
  state: AppState,
  identity: SpaceIdentity,
  sessionAccountId: string | null,
  places: IsolationPlaces
): IsolationTarget[] {
  const { join } = places.platform === 'windows' ? win32 : posix
  const { home, xdgConfigHome } = places
  const own = new Set([
    ...identity.claudeAccountIds,
    ...identity.codexAccountIds,
    identity.grokAccountId,
    identity.githubAccountId,
    sessionAccountId
  ])
  const targets: IsolationTarget[] = []
  const accountFolders = [
    ...state.aiAccounts.map((account) => ({ id: account.id, folder: account.configDir })),
    ...state.githubAccounts.map((account) => ({ id: account.id, folder: account.ghConfigDir }))
  ]
  for (const { id, folder } of accountFolders) {
    if (!own.has(id)) {
      targets.push({ kind: 'folder', path: folder }, { kind: 'command', pattern: `*${id}*` })
    }
  }
  targets.push(
    { kind: 'file', path: join(home, '.codex', 'auth.json') },
    { kind: 'file', path: join(home, '.grok', 'auth.json') },
    { kind: 'file', path: join(home, '.claude', '.credentials.json') }
  )
  // No space uses gh's default login, including a space with no GitHub account.
  const ghDefault = xdgConfigHome
    ? join(xdgConfigHome, 'gh')
    : places.platform === 'windows'
      ? join(places.appData, 'GitHub CLI')
      : join(home, '.config', 'gh')
  targets.push(
    { kind: 'folder', path: ghDefault },
    ...pathSpellings(ghDefault, places.platform).map((spelling): IsolationTarget => ({
      kind: 'command',
      pattern: `*${spelling}*`
    }))
  )
  if (identity.claudeAccountIds.length > 0 && sessionAccountId !== null) {
    targets.push({ kind: 'file', path: join(home, '.claude.json') })
  }
  if (places.platform === 'windows') {
    targets.push(
      { kind: 'file', path: places.secretsVault },
      { kind: 'file', path: `${places.secretsVault}.damaged` },
      ...windowsCredentialFolders(places).map((path): IsolationTarget => ({ kind: 'folder', path }))
    )
    // PowerShell and cmd read a command without regard to case; a rule's pattern may not. Text rules
    // are best-effort: a mixed-case spelling such as CmdKey still gets past them.
    const words = [
      ...WINDOWS_CREDENTIAL_TOOLS,
      ...WINDOWS_CREDENTIAL_TEXT,
      win32.basename(places.secretsVault)
    ]
    const spellings = words.flatMap((word) => [word, word.toLowerCase(), word.toUpperCase()])
    for (const word of new Set(spellings)) {
      targets.push({ kind: 'command', pattern: `*${word}*` })
    }
    return targets
  }
  for (const command of ['security', '/usr/bin/security']) {
    for (const form of [
      '*find-*password*',
      '*dump-keychain*',
      '*export*',
      '-i*',
      '-* -i',
      '-* -i *'
    ]) {
      targets.push({ kind: 'command', pattern: `${command} ${form}` })
    }
  }
  // Moly's lid setting may let this user run pmset through sudo with no password. Best-effort, as
  // text rules are: a word split by quotes or a variable still gets past Claude's rule.
  targets.push({ kind: 'command', pattern: '*sudo *pmset*' })
  return targets
}

function fileRules(path: string, platform: Platform): string[] {
  const rulePath = claudeRulePath(path, platform)
  return [`Read(${rulePath})`, `Edit(${rulePath})`]
}

// Command rules keep a path's native spellings: they match the command's text.
function commandRules(pattern: string, platform: Platform): string[] {
  return platform === 'windows'
    ? [`Bash(${pattern})`, `PowerShell(${pattern})`]
    : [`Bash(${pattern})`]
}

function claudeRules(target: IsolationTarget, platform: Platform): string[] {
  switch (target.kind) {
    case 'folder':
      return fileRules(`${target.path}/**`, platform)
    case 'file':
      return fileRules(target.path, platform)
    case 'command':
      return commandRules(target.pattern, platform)
  }
}

export function isolationDenyRules(
  state: AppState,
  identity: SpaceIdentity,
  sessionAccountId: string | null,
  places: IsolationPlaces
): string[] {
  return isolationTargets(state, identity, sessionAccountId, places).flatMap((target) =>
    claudeRules(target, places.platform)
  )
}
