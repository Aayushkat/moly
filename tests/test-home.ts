import { mkdirSync } from 'node:fs'
import { normaliseEnvNames } from '../src/main/env/env-names'
import { homeEnv, homeFolders, withSystemEnv } from '../src/main/env/home-env'
import { detectPlatform, type Platform } from '../src/shared/platform'

/** The system the tests run on; Linux test runs build a macOS-style home. */
export const hostPlatform: Platform = detectPlatform(process.platform) ?? 'mac'

// Live probes need the real login keychain and CLI config dirs.
export const keepsRealHome = (env: NodeJS.ProcessEnv): boolean =>
  Boolean(env['MOLY_SELFCHECK'] || env['MOLY_KEYCHAIN_TEST'])

/** PATH and the system variables a child needs to run at all, copied from `base` when present. */
export function keptSystemEnv(base: NodeJS.ProcessEnv, platform: Platform): NodeJS.ProcessEnv {
  const env = normaliseEnvNames(base, platform)
  const path = env['PATH'] === undefined ? {} : { PATH: env['PATH'] }
  return platform === 'mac' ? path : withSystemEnv(path, env)
}

/** The folders homeEnv points at, to create before use. */
export function testHomeFolders(home: string, platform: Platform): string[] {
  return [home, ...homeFolders(home, platform)]
}

/** Creates the folders and returns homeEnv(home, platform). The only function here that touches disk. */
export function makeTestHome(home: string, platform: Platform): Record<string, string> {
  for (const folder of testHomeFolders(home, platform)) mkdirSync(folder, { recursive: true })
  return homeEnv(home, platform)
}
