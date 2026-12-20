import { win32 } from 'node:path'
import type { Platform } from '../../shared/platform'

/**
 * Where "the user's folder" is. Windows: HOME is set alongside USERPROFILE because Git for Windows reads it
 * first, and an inherited one would point back at the real profile.
 */
export function profileEnv(home: string, platform: Platform): Record<string, string> {
  if (platform === 'mac') return { HOME: home }
  const profile = win32.normalize(home)
  const { root } = win32.parse(profile)
  return {
    HOME: profile,
    USERPROFILE: profile,
    HOMEDRIVE: root.replace(/[\\/]$/, ''),
    HOMEPATH: `\\${profile.slice(root.length)}`
  }
}

function appData(profile: string): { roaming: string; local: string; temp: string } {
  const local = win32.join(profile, 'AppData', 'Local')
  return {
    roaming: win32.join(profile, 'AppData', 'Roaming'),
    local,
    temp: win32.join(local, 'Temp')
  }
}

/** A whole moved home: the profile plus, on Windows, its AppData and temp folders. */
export function homeEnv(home: string, platform: Platform, temp?: string): Record<string, string> {
  if (platform === 'mac') return temp === undefined ? { HOME: home } : { HOME: home, TMPDIR: temp }
  const { roaming, local, temp: ownTemp } = appData(win32.normalize(home))
  const tempFolder = temp ?? ownTemp
  return {
    ...profileEnv(home, platform),
    APPDATA: roaming,
    LOCALAPPDATA: local,
    TEMP: tempFolder,
    TMP: tempFolder
  }
}

/**
 * The folders under `home` that homeEnv(home, platform, temp) points at and must exist before a child
 * starts; a missing TEMP breaks installers.
 */
export function homeFolders(home: string, platform: Platform, temp?: string): string[] {
  if (platform === 'mac') return []
  const { roaming, local, temp: ownTemp } = appData(win32.normalize(home))
  return [roaming, temp === undefined ? ownTemp : local]
}

/** Every name homeEnv can set, for allow-lists. */
export const HOME_ENV_NAMES: Record<Platform, readonly string[]> = {
  mac: ['HOME', 'TMPDIR'],
  windows: [
    'HOME',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'APPDATA',
    'LOCALAPPDATA',
    'TEMP',
    'TMP'
  ]
}

// What a Windows process needs to start and find programs; none is secret or points into the profile.
export const WINDOWS_SYSTEM_ENV: readonly string[] = [
  'SYSTEMROOT',
  'WINDIR',
  'SYSTEMDRIVE',
  'COMSPEC',
  'PATHEXT',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'PROCESSOR_ARCHITECTURE',
  'USERNAME'
]

/**
 * A Windows child's `env` plus each system variable it lacks and `own` (an env with upper-case names) has.
 * A Windows child without SYSTEMROOT cannot open a network socket. `env` wins over `own`.
 */
export function withSystemEnv(env: NodeJS.ProcessEnv, own: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const system = WINDOWS_SYSTEM_ENV.flatMap((name) => {
    const value = own[name]
    return value === undefined ? [] : [[name, value]]
  })
  return { ...Object.fromEntries(system), ...env }
}
