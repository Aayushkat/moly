import type { Platform } from '../../shared/platform'
import { samePath } from '../../shared/path-rules'
import { envValue, type GuardEnv } from './guard-env'

export type GuardedVariable = 'CLAUDE_CONFIG_DIR' | 'CODEX_HOME' | 'GROK_HOME' | 'GH_CONFIG_DIR'

// Grok has no default login, so an empty GROK_HOME never matches. Inside a Grok session neither
// claude nor codex runs: an empty folder there would mean the Mac's default login. On macOS folders
// are compared as raw strings, which is stricter than comparing the paths they name; on Windows
// lexically, as one folder has many spellings there (case, '/' or '\', a trailing separator).
export function folderMatches(
  variable: GuardedVariable,
  env: GuardEnv,
  platform: Platform
): boolean {
  const own = envValue(env, variable)
  const expected = envValue(env, `MOLY_${variable}`)
  const same = platform === 'windows' ? samePath(own, expected, 'windows') : own === expected
  switch (variable) {
    case 'CLAUDE_CONFIG_DIR':
    case 'CODEX_HOME':
      return envValue(env, 'MOLY_GROK_HOME') === '' && same
    case 'GROK_HOME':
      return own !== '' && same
    case 'GH_CONFIG_DIR':
      return same
  }
}
