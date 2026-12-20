import type { Platform } from '../shared/platform'
import { envName, normaliseEnvNames } from './env/env-names'
import { platform } from './platform'

// Auth, endpoint and git-identity variables that would override the account a command is meant
// to run under. Everything else, PATH and HOME included, passes through.
export const AMBIENT_AUTH_KEYS: readonly string[] = [
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
  'CODEX_CONFIG',
  'CODEX_ACCESS_TOKEN',
  'CODEX_API_KEY',
  'OPENAI_API_KEY',
  'GROK_HOME',
  'XAI_API_KEY',
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GITHUB_PERSONAL_ACCESS_TOKEN',
  'GITHUB_PAT',
  'GH_PAT',
  'GITHUB_OAUTH_TOKEN',
  'HOMEBREW_GITHUB_API_TOKEN',
  'GITHUB_API_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITHUB_ENTERPRISE_TOKEN',
  'GH_HOST',
  'GH_REPO',
  'GH_CONFIG_DIR',
  'GIT_CONFIG_COUNT',
  'GIT_CONFIG_PARAMETERS',
  'GIT_AUTHOR_NAME',
  'GIT_AUTHOR_EMAIL',
  'GIT_COMMITTER_NAME',
  'GIT_COMMITTER_EMAIL',
  'GIT_SSH',
  'GIT_SSH_COMMAND'
]

export const AMBIENT_AUTH_PREFIXES: readonly string[] = [
  'CLAUDE_CODE_OAUTH_',
  'ANTHROPIC_',
  'GIT_CONFIG_KEY_',
  'GIT_CONFIG_VALUE_',
  'MOLY_SECRET_'
]

export function cleanAmbientEnv(
  env: NodeJS.ProcessEnv,
  on: Platform = platform
): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(normaliseEnvNames(env, on)).filter(
      ([name]) =>
        !AMBIENT_AUTH_KEYS.includes(name) &&
        !AMBIENT_AUTH_PREFIXES.some((prefix) => name.startsWith(prefix))
    )
  )
}

/** The names, as `env` spells them, that cleanAmbientEnv drops. */
export function droppedAmbientNames(env: NodeJS.ProcessEnv, on: Platform = platform): string[] {
  const kept = cleanAmbientEnv(env, on)
  return Object.keys(env).filter((name) => !(envName(name, on) in kept))
}
