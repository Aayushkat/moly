import type { Platform } from '../../shared/platform'

/** The one spelling `name` has inside Moly on `platform`. */
export function envName(name: string, platform: Platform): string {
  return platform === 'windows' ? name.toUpperCase() : name
}

/**
 * Windows reads variable names case-insensitively, so inside Moly every name there is upper-case: one
 * spelling per variable, which every filter and every `env.PATH` read relies on. When spellings collide the
 * upper-case one wins (the one Node keeps for a child), otherwise the last one. macOS: `env` itself.
 */
export function normaliseEnvNames(env: NodeJS.ProcessEnv, platform: Platform): NodeJS.ProcessEnv {
  if (platform === 'mac') return env
  const defined = Object.entries(env).filter(
    (entry): entry is [string, string] => entry[1] !== undefined
  )
  const isUpper = ([name]: [string, string]): boolean => name === name.toUpperCase()
  const ordered = [...defined.filter((entry) => !isUpper(entry)), ...defined.filter(isUpper)]
  return Object.fromEntries(ordered.map(([name, value]) => [envName(name, platform), value]))
}
