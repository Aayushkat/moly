import { tEnglish } from '../../renderer/src/strings/english'
import type { Platform } from '../../shared/platform'
import { codexAuthStoreArgs } from '../codex/auth-store'
import { codexAppServerFlags } from './codex-flags'
import { folderMatches, type GuardedVariable } from './folder-rules'
import { ghRefusal, parseGh } from './gh-rules'
import { envValue, inSession, variableMissing, type GuardEnv, type Refusal } from './guard-env'

/** The guards installed on PATH under the real program's name. */
export const SHIM_NAMES = ['claude', 'codex', 'grok', 'gh'] as const

const GUARD_NAMES = [...SHIM_NAMES, 'codex-wrapper'] as const

/** What only codex-acp may read: the session config with MCP credentials and the profile's tables. */
export const CODEX_WRAPPER_DROPS = [
  'CODEX_CONFIG',
  'MOLY_CODEX_CREDENTIAL_DENY',
  'MOLY_CODEX_GIT_WRITES'
]

export type GuardName = (typeof GUARD_NAMES)[number]

/** `find`: the first program of that name on PATH outside the launchers' folder. */
export type Program = { find: string } | { path: string }

/** Arguments added in front of the caller's argument at `at`. */
export type Insert = { at: 0 | 1; args: string[] }

export type Decision =
  ({ verdict: 'refuse' } & Refusal) | { verdict: 'run'; program: Program; insert: Insert }

const FOLDER_OF: Record<'claude' | 'codex' | 'grok', GuardedVariable> = {
  claude: 'CLAUDE_CONFIG_DIR',
  codex: 'CODEX_HOME',
  grok: 'GROK_HOME'
}

function refuse(refusal: Refusal): Decision {
  return { verdict: 'refuse', ...refusal }
}

function run(program: Program, insert: Insert = { at: 0, args: [] }): Decision {
  return { verdict: 'run', program, insert }
}

/** The verdict on one guarded call; never carries the caller's arguments. */
export function decide(
  name: GuardName,
  args: readonly string[],
  env: GuardEnv,
  platform: Platform
): Decision {
  switch (name) {
    case 'claude':
    case 'codex':
    case 'grok':
      if (inSession(env) && !folderMatches(FOLDER_OF[name], env, platform))
        return refuse({ code: 1, message: tEnglish('isolation.refused') })
      return run(
        { find: name },
        { at: 0, args: name === 'codex' ? codexAuthStoreArgs(platform) : [] }
      )
    case 'gh': {
      const refusal = ghRefusal(parseGh(args), env, platform)
      if (refusal) return refuse(refusal)
      return run({ find: 'gh' })
    }
    case 'codex-wrapper': {
      const executable = envValue(env, 'MOLY_CODEX_EXECUTABLE')
      if (executable === '') return refuse(variableMissing('MOLY_CODEX_EXECUTABLE'))
      if (args[0] !== 'app-server')
        return run({ path: executable }, { at: 0, args: codexAuthStoreArgs(platform) })
      const flags = codexAppServerFlags(env, platform)
      if (!Array.isArray(flags)) return refuse(flags)
      return run({ path: executable }, { at: 1, args: flags })
    }
  }
}

export function isGuardName(value: string | undefined): value is GuardName {
  return GUARD_NAMES.some((name) => name === value)
}
