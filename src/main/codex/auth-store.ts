import type { Platform } from '../../shared/platform'

// Codex's OS credential store is shared by every CODEX_HOME of a Windows user, so accounts would
// merge; the file store keeps each sign-in in its own CODEX_HOME\auth.json. Every path that starts
// Codex adds this (tests/main/codex-auth-store.test.ts lists them). macOS keeps the store an existing
// account already signed in with. Key and value: Codex 0.165 config, `cli_auth_credentials_store`.
export function codexAuthStoreArgs(platform: Platform): string[] {
  return platform === 'windows' ? ['-c', 'cli_auth_credentials_store="file"'] : []
}
