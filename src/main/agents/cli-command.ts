import { win32 } from 'node:path'
import type { Platform } from '../../shared/platform'
import { installFolders } from './cli-installers'

/** A CLI as Moly starts it: `args` go before the caller's own. On macOS `args` is always empty. */
export interface CliCommand {
  command: string
  args: string[]
}

export function cliArgv(cli: CliCommand, args: readonly string[]): [string, string[]] {
  return [cli.command, [...cli.args, ...args]]
}

// The launchers Moly can start or read; `.com` and anything else PATHEXT lists are ignored.
const LAUNCHER_EXTENSIONS = ['.exe', '.cmd', '.bat']
const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD'

/** The file names `bin` is looked up under in one folder, in order. Windows never tries the bare name. */
export function executableNames(
  bin: string,
  platform: Platform,
  pathExt: string | undefined
): string[] {
  if (platform === 'mac') return [bin]
  if (LAUNCHER_EXTENSIONS.includes(win32.extname(bin).toLowerCase())) return [bin]
  const listed = (pathExt?.trim() || DEFAULT_PATHEXT)
    .split(';')
    .map((ext) => ext.trim().toLowerCase())
  return [...new Set(listed)]
    .filter((ext) => LAUNCHER_EXTENSIONS.includes(ext))
    .map((ext) => `${bin}${ext}`)
}

/** Folders the vendors' installers and npm use whether or not they made it onto PATH, searched after it. */
export function vendorFolders(
  env: NodeJS.ProcessEnv,
  realHome: string,
  platform: Platform
): string[] {
  if (platform === 'mac') return []
  const appData = env['APPDATA']
  return [...installFolders(env, realHome), ...(appData ? [win32.join(appData, 'npm')] : [])]
}
