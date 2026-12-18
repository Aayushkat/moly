import type { Platform } from './platform'

// Lexical path rules for both systems. Nothing here touches the disk: containment that must hold
// against links goes through realpath first (src/main/path-check.ts).

interface AbsolutePath {
  /** '' on mac; 'C:' or '//server/share' on windows, in the path's own spelling. */
  root: string
  /** '.' dropped and '..' resolved, never above the root. */
  segments: string[]
}

// \\?\, \\.\, //?/, //./ and their mixed spellings, and the NT \??\ prefix.
const DEVICE_NAMESPACE = /^(?:[\\/]{2}[?.](?:[\\/]|$)|\\\?\?\\)/
const DRIVE_ROOT = /^[A-Za-z]:(?=[\\/])/
const UNC_ROOT = /^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)(?=[\\/]|$)/
const SHORT_GIT_NAME = /^git~\d+$/

const separators = (platform: Platform): RegExp => (platform === 'windows' ? /[\\/]+/ : /\/+/)

export function isDeviceNamespace(path: string, platform: Platform): boolean {
  return platform === 'windows' && DEVICE_NAMESPACE.test(path)
}

function pathSegments(path: string, platform: Platform): string[] {
  return path.split(separators(platform)).filter((segment) => segment !== '')
}

function resolveDots(segments: readonly string[]): string[] {
  const resolved: string[] = []
  for (const segment of segments) {
    if (segment === '..') resolved.pop()
    else if (segment !== '.') resolved.push(segment)
  }
  return resolved
}

function parseAbsolute(path: string, platform: Platform): AbsolutePath | null {
  if (platform === 'mac') {
    return path.startsWith('/')
      ? { root: '', segments: resolveDots(pathSegments(path, platform)) }
      : null
  }
  if (isDeviceNamespace(path, platform)) return null
  const unc = UNC_ROOT.exec(path)
  const root = unc ? `//${unc[1]}/${unc[2]}` : DRIVE_ROOT.exec(path)?.[0]
  if (root === undefined) return null
  const rest = path.slice(unc ? unc[0].length : root.length)
  return { root, segments: resolveDots(pathSegments(rest, platform)) }
}

// NTFS compares names case-insensitively and keeps NFC and NFD names apart; APFS is the other way round.
const fold = (text: string, platform: Platform): string =>
  platform === 'windows' ? text.toLowerCase() : text.normalize('NFC')

/** Comparison form of a path. Never handed to the OS.
 *  windows: '\' → '/', repeated '/' collapsed, trailing '/' trimmed (not from 'c:/'), lower-cased.
 *  mac:     repeated '/' collapsed, trailing '/' trimmed (not from '/'), NFC. Case kept.
 *  An absolute path also has '.' dropped and '..' resolved lexically. */
export function pathKey(path: string, platform: Platform): string {
  const absolute = parseAbsolute(path, platform)
  if (absolute === null) {
    const lead = separators(platform).test(path.charAt(0)) ? '/' : ''
    return fold(lead + pathSegments(path, platform).join('/'), platform)
  }
  const tail = absolute.segments.join('/')
  const separator = absolute.root.startsWith('//') && tail === '' ? '' : '/'
  return fold(`${absolute.root}${separator}${tail}`, platform)
}

export function samePath(a: string, b: string, platform: Platform): boolean {
  return pathKey(a, platform) === pathKey(b, platform)
}

/** The segments of `path` below `root`, in `path`'s own spelling; null when outside or not comparable. */
function segmentsBelow(path: string, root: string, platform: Platform): string[] | null {
  const inner = parseAbsolute(path, platform)
  const outer = parseAbsolute(root, platform)
  if (inner === null || outer === null) return null
  if (fold(inner.root, platform) !== fold(outer.root, platform)) return null
  if (inner.segments.length < outer.segments.length) return null
  const sameSegments = outer.segments.every(
    (segment, index) => fold(segment, platform) === fold(inner.segments[index] ?? '', platform)
  )
  return sameSegments ? inner.segments.slice(outer.segments.length) : null
}

/** `path` is `root` or below it, by whole segments. False if either is in a refused namespace or not absolute. */
export function isWithin(path: string, root: string, platform: Platform): boolean {
  return segmentsBelow(path, root, platform) !== null
}

/** Strictly below. */
export function isBelow(path: string, root: string, platform: Platform): boolean {
  return (segmentsBelow(path, root, platform)?.length ?? 0) > 0
}

/** The part of `path` below `root`, in `path`'s own spelling with '/' separators; '' for the root; null outside. */
export function relativeWithin(path: string, root: string, platform: Platform): string | null {
  return segmentsBelow(path, root, platform)?.join('/') ?? null
}

/** A segment the filesystem resolves to `.git`. On windows, Win32 drops a stream suffix and trailing dots
 *  and spaces, and an 8.3 short name such as GIT~1 can name the folder. */
export function isGitSegment(segment: string, platform: Platform): boolean {
  if (platform === 'mac') return segment.toLowerCase() === '.git'
  const name = (segment.split(':')[0] ?? '').replace(/[. ]+$/, '').toLowerCase()
  return name === '.git' || SHORT_GIT_NAME.test(name)
}

/** A name Moly refuses to create or open inside a worktree: empty, '..', a `.git` name, or on windows a name
 *  Win32 would open as another one (a stream after ':', or the name without its trailing dots and spaces). */
export function isUnsafeSegment(segment: string, platform: Platform): boolean {
  if (segment === '' || segment === '..' || isGitSegment(segment, platform)) return true
  return platform === 'windows' && (segment.includes(':') || /[. ]$/.test(segment))
}

export function hasGitSegment(path: string, platform: Platform): boolean {
  return pathSegments(path, platform).some((segment) => isGitSegment(segment, platform))
}

/** The form a folder name is stored in: NFC on mac, unchanged on windows. */
export function storedForm(path: string, platform: Platform): string {
  return platform === 'mac' ? path.normalize('NFC') : path
}
