import type { Platform } from '../../shared/platform'
import { normaliseEnvNames } from '../env/env-names'
import { withSystemEnv } from '../env/home-env'

// Empty and outside every folder macOS protects. A child touching its working folder makes macOS ask
// for that folder on Moly's behalf, and the folder Moly started in may be a protected one.
const MAC_DEFAULT_CWD = '/var/empty'

interface PlatformStartOptions {
  cwd?: string | URL
  detached?: boolean
  windowsHide?: boolean
  env?: NodeJS.ProcessEnv
}

/**
 * macOS: the options, in MAC_DEFAULT_CWD when they name no folder. Windows: no console window and never
 * detached, whatever was asked — a detached child gets a console of its own there, and Windows has no
 * process groups to lead — and an explicit env with one spelling per name, so
 * `{ ...process.env, PATH: x }` reaches the child with PATH x, and with the system variables of `own`
 * (Moly's env) it lacks, so no minimal env starts a broken child.
 */
export function startOptions<T extends PlatformStartOptions>(
  options: T,
  platform: Platform,
  own: NodeJS.ProcessEnv
): T {
  if (platform === 'mac')
    return options.cwd === undefined ? { ...options, cwd: MAC_DEFAULT_CWD } : options
  const windows = { ...options, detached: false, windowsHide: true }
  if (!options.env) return windows
  const env = normaliseEnvNames(options.env, platform)
  return { ...windows, env: withSystemEnv(env, normaliseEnvNames(own, platform)) }
}
