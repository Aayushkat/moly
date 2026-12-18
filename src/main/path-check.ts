import { realpath } from 'node:fs/promises'
import { basename } from 'node:path'
import {
  hasGitSegment,
  isBelow,
  isDeviceNamespace,
  isGitSegment,
  isUnsafeSegment,
  isWithin,
  relativeWithin,
  samePath,
  storedForm
} from '../shared/path-rules'
import { platform } from './platform'

// The path rules bound to the system Moly runs on; main code calls these, and the rules themselves are tested
// per platform in src/shared/path-rules.ts.

export const isSamePath = (a: string, b: string): boolean => samePath(a, b, platform)

export const within = (path: string, root: string): boolean => isWithin(path, root, platform)

export const below = (path: string, root: string): boolean => isBelow(path, root, platform)

/** `path` below `root` with '/' separators, '' for the root itself, null outside it. */
export const relativeInside = (path: string, root: string): string | null =>
  relativeWithin(path, root, platform)

export const isGitName = (segment: string): boolean => isGitSegment(segment, platform)

export const hasGitName = (path: string): boolean => hasGitSegment(path, platform)

export const isPlainName = (name: string): boolean =>
  basename(name) === name && name !== '.' && name !== '..' && name !== ''

export const isUnsafeName = (segment: string): boolean => isUnsafeSegment(segment, platform)

export const isDevicePath = (path: string): boolean => isDeviceNamespace(path, platform)

export const storedPath = (path: string): string => storedForm(path, platform)

/** Safety containment: both sides through realpath, then whole-segment comparison. Resolves to the real path
 *  of `path`, or null when it is outside `root`. Rejects with the realpath error (ENOENT included).
 *  The promise realpath, not the sync one: only it resolves Windows 8.3 short names. */
export async function realWithin(path: string, root: string): Promise<string | null> {
  const [realPath, realRoot] = await Promise.all([realpath(path), realpath(root)])
  return within(realPath, realRoot) ? realPath : null
}
