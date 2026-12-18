import type { Platform } from '../../shared/platform'
import { t } from '../../renderer/src/strings/t'

const DRIVE_ROOT = /^([A-Za-z]):[\\/]/

// A drive letter and the segments below it. Only a drive path has a documented Claude rule form, so
// any other (a network share, a device path, a relative path) stops the launch rather than start it unprotected.
function drivePath(path: string): { drive: string; segments: string[] } {
  const drive = DRIVE_ROOT.exec(path)?.[1]
  if (drive === undefined) throw new Error(t('errors.isolation.unprotectedPath', { path }))
  return {
    drive,
    segments: path
      .slice(2)
      .split(/[\\/]+/)
      .filter((segment) => segment !== '')
  }
}

/** Claude file rules take the POSIX form of an absolute path: //Users/a on macOS, //c/Users/a on Windows. */
export function claudeRulePath(path: string, platform: Platform): string {
  if (platform === 'mac') return `/${path}`
  const { drive, segments } = drivePath(path)
  return `//${drive.toLowerCase()}/${segments.join('/')}`
}

/** How a command line may spell a path: on Windows as PowerShell and cmd, mixed, and Git Bash write it. */
export function pathSpellings(path: string, platform: Platform): string[] {
  if (platform === 'mac') return [path]
  const { drive, segments } = drivePath(path)
  const tail = segments.join('/')
  return [...new Set([path, `${drive}:/${tail}`, `/${drive.toLowerCase()}/${tail}`])]
}
