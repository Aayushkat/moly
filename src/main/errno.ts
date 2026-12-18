import { unlinkSync } from 'node:fs'
import { lstat, unlink } from 'node:fs/promises'
import { t, type StringKey } from '../renderer/src/strings/t'
import type { Platform } from '../shared/platform'
import { platform as systemPlatform } from './platform'

export function codeOf(error: unknown): string {
  if (
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^E[A-Z0-9_]+$/.test(error.code)
  )
    return error.code
  return 'UNKNOWN'
}

/** The exit status of a program that ran and failed, from execFileSync's error; undefined when it did not exit. */
export function exitStatus(error: unknown): number | undefined {
  return error instanceof Error && 'status' in error && typeof error.status === 'number'
    ? error.status
    : undefined
}

// On Windows a file another program has open (a scanner, the indexer, Explorer, a terminal) cannot be
// renamed over, renamed away or deleted for a moment. These codes are what that looks like there.
const HELD_CODES = ['EPERM', 'EACCES', 'EBUSY']

export function isHeld(error: unknown, platform: Platform): boolean {
  return platform === 'windows' && HELD_CODES.includes(codeOf(error))
}

// The file an error names (an entry inside a folder that could not be removed), else `fallback`.
function heldPath(error: unknown, fallback: string): string {
  return error instanceof Error && 'path' in error && typeof error.path === 'string'
    ? error.path
    : fallback
}

function failed(key: StringKey, path: string, error: unknown, platform: Platform): Error {
  const code = codeOf(error)
  const message = isHeld(error, platform)
    ? t('errors.fileHeld', { path: heldPath(error, path), code })
    : t(key, { path, code })
  return new Error(message, { cause: error })
}

export function deleteFailed(path: string, error: unknown): Error {
  return failed('errors.remove.deleteFailed', path, error, systemPlatform)
}

export function fileFailed(path: string, error: unknown, platform = systemPlatform): Error {
  return failed('errors.fileFailed', path, error, platform)
}

export async function atPath<T>(
  path: string,
  work: Promise<T>,
  failed: (path: string, error: unknown) => Error = fileFailed
): Promise<T> {
  try {
    return await work
  } catch (error) {
    throw failed(path, error)
  }
}

export async function unlinkGone(path: string, deleted?: () => void): Promise<void> {
  try {
    await unlink(path)
    deleted?.()
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) throw deleteFailed(path, error)
  }
}

export function unlinkGoneSync(path: string, deleted?: () => void): void {
  try {
    unlinkSync(path)
    deleted?.()
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) throw deleteFailed(path, error)
  }
}

export function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

export function isPermissionDenied(error: unknown): boolean {
  return hasCode(error, 'EACCES') || hasCode(error, 'EPERM')
}

// A path that is not reachable as a folder: missing, a file on the way, or a link loop.
export const NO_FOLDER = ['ENOENT', 'ENOTDIR', 'ELOOP']

export const UNREADABLE = ['ENOENT', 'ELOOP', 'ENOTDIR', 'EACCES', 'EPERM']

export async function unlessCode<T, F>(
  code: string | readonly string[],
  fallback: F,
  op: Promise<T>
): Promise<T | F> {
  try {
    return await op
  } catch (error) {
    if ([code].flat().some((one) => hasCode(error, one))) return fallback
    throw error
  }
}

export const exists = async (path: string): Promise<boolean> =>
  (await atPath(path, unlessCode('ENOENT', null, lstat(path)))) !== null
