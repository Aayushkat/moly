import {
  link,
  lstat,
  mkdir,
  readFile,
  readlink,
  realpath,
  rename,
  stat,
  symlink,
  unlink
} from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { t } from '../renderer/src/strings/t'
import { samePath } from '../shared/path-rules'
import type { Platform } from '../shared/platform'
import { writeAtomically } from './atomic-write'
import { exists, hasCode, unlessCode } from './errno'
import { KeyedQueue } from './keyed-queue'
import { platform } from './platform'
import { isRecord } from '../shared/record'

export type SharedKind = 'folder' | 'file'

/** `broken`: a file Moly hard-linked that is no longer the target's file, because a program saved it by
 *  rename. `other`: an entry Moly did not link here, or a link to somewhere else. */
export type LinkState = 'linked' | 'missing' | 'broken' | 'other'

export class CannotLink extends Error {
  constructor(
    /** The side of the link that cannot take part in it. */
    readonly path: string,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options)
    this.name = 'CannotLink'
  }
}

export interface LinkDeps {
  platform: Platform
  symlink: typeof symlink
  link: typeof link
  realpathNative: (path: string) => Promise<string>
}

// The promise realpath is the native one; on Windows it shows a mapped network drive as its UNC path.
const withDefaults = (deps: Partial<LinkDeps>): LinkDeps => ({
  platform,
  symlink,
  link,
  realpathNative: (path) => realpath(path),
  ...deps
})

// A hard link broken by a rename-save looks like any file the user put there; this journal, one per
// folder, is the only record of which names Moly linked and to what.
const LEDGER = '.molylab-links.json'
const ledgerQueue = new KeyedQueue()

const isNetworkPath = (path: string): boolean => /^[\\/]{2}(?![?.][\\/])/.test(path)

// A target is read as a symbolic link reads it: against the folder the link sits in.
const targetOf = (path: string, target: string): string => resolve(dirname(path), target)

/** Refuses, on Windows, a link from `folder` to `target` when either is on a network drive. Nothing is
 *  touched. */
export async function checkLinkable(
  target: string,
  folder: string,
  deps: Partial<LinkDeps> = {}
): Promise<void> {
  const d = withDefaults(deps)
  if (d.platform !== 'windows') return
  for (const side of [resolve(folder, target), resolve(folder)]) {
    if (isNetworkPath(await nearestReal(side, d))) {
      throw new CannotLink(side, t('errors.link.network', { path: side }))
    }
  }
}

/** macOS: a symbolic link for both kinds. Windows, without admin rights or Developer Mode: a junction for a
 *  folder, a hard link recorded in the folder's journal for a file. */
export async function linkShared(
  target: string,
  path: string,
  kind: SharedKind,
  deps: Partial<LinkDeps> = {}
): Promise<void> {
  const d = withDefaults(deps)
  if (d.platform === 'mac') return d.symlink(target, path)
  const absolute = targetOf(path, target)
  await checkLinkable(absolute, dirname(path), d)
  if (kind === 'folder') return d.symlink(absolute, path, 'junction')
  try {
    await d.link(absolute, path)
  } catch (error) {
    if (!hasCode(error, 'EXDEV')) throw error
    const message = t('errors.link.otherVolume', { path, target: absolute })
    throw new CannotLink(path, message, { cause: error })
  }
  await updateLedger(dirname(path), (ledger) => ({ ...ledger, [basename(path)]: absolute }))
}

export async function linkState(
  path: string,
  target: string,
  kind: SharedKind,
  deps: Partial<LinkDeps> = {}
): Promise<LinkState> {
  const d = withDefaults(deps)
  const entry = await unlessCode('ENOENT', null, lstat(path))
  if (entry === null) return 'missing'
  if (d.platform === 'mac' || kind === 'folder' || entry.isSymbolicLink()) {
    const linked = await linkedTarget(path, d)
    return linked !== null && samePath(linked, targetOf(path, target), d.platform)
      ? 'linked'
      : 'other'
  }
  if (await sameFile(path, targetOf(path, target))) return 'linked'
  return Object.hasOwn(await linkedFiles(dirname(path)), basename(path)) ? 'broken' : 'other'
}

/** Links a missing entry, and links a broken one again with the target winning: a broken copy whose bytes
 *  differ from the target's is kept in `.molylab-preserved` and its path returned. An entry that is not
 *  Moly's link is left alone. */
export async function ensureShared(
  target: string,
  path: string,
  kind: SharedKind,
  deps: Partial<LinkDeps> = {}
): Promise<string | null> {
  const d = withDefaults(deps)
  const state = await linkState(path, target, kind, d)
  if (state === 'linked' || state === 'other') return null
  let preserved: string | null = null
  if (state === 'broken') {
    const [copy, original] = await Promise.all([readFile(path), readFile(targetOf(path, target))])
    if (copy.equals(original)) await unlink(path)
    else preserved = await preserveEntry(dirname(path), basename(path))
  }
  await linkShared(target, path, kind, d)
  return preserved
}

/** Where a link at `path` leads, resolved against its folder; null when `path` is not a link Moly made.
 *  On Windows that includes a journalled file, broken or not. */
export async function linkedTarget(
  path: string,
  deps: Partial<LinkDeps> = {}
): Promise<string | null> {
  const d = withDefaults(deps)
  const entry = await unlessCode('ENOENT', null, lstat(path))
  if (entry === null) return null
  if (entry.isSymbolicLink()) return resolve(dirname(path), await readlink(path))
  if (d.platform === 'mac' || !entry.isFile()) return null
  return (await linkedFiles(dirname(path)))[basename(path)] ?? null
}

/** Removes a link Moly made, never what it leads to; a junction is unlinked like a symbolic link. A
 *  journalled file that is no longer its target's file is a diverged copy: it is kept in
 *  `.molylab-preserved` and its path returned. */
export async function unlinkShared(path: string): Promise<string | null> {
  const name = basename(path)
  const target = (await linkedFiles(dirname(path)))[name]
  if (target === undefined) {
    await unlessCode('ENOENT', undefined, unlink(path))
    return null
  }
  const diverged = (await exists(path)) && !(await sameFile(path, target))
  const preserved = diverged ? await preserveEntry(dirname(path), name) : null
  if (!diverged) await unlessCode('ENOENT', undefined, unlink(path))
  await updateLedger(dirname(path), (ledger) =>
    Object.fromEntries(Object.entries(ledger).filter(([key]) => key !== name))
  )
  return preserved
}

/** Moves a real entry out of the way of a link into `<dir>/.molylab-preserved`; returns where it went.
 *  A Windows file name cannot hold the time's ':'. */
export async function preserveEntry(dir: string, name: string): Promise<string> {
  const preserved = join(dir, '.molylab-preserved')
  await mkdir(preserved, { recursive: true })
  const time = new Date().toISOString()
  const saved = join(
    preserved,
    `${name}-${platform === 'windows' ? time.replaceAll(':', '-') : time}`
  )
  await rename(join(dir, name), saved)
  return saved
}

// A missing target can only be a symbolic link's or a junction's, never a hard link's.
export async function kindOf(target: string): Promise<SharedKind> {
  const info = await unlessCode('ENOENT', null, stat(target))
  return info === null || info.isDirectory() ? 'folder' : 'file'
}

// A junction may lead to a folder that does not exist yet; its nearest existing parent says where it lies.
async function nearestReal(path: string, d: LinkDeps): Promise<string> {
  for (let current = path; ; current = dirname(current)) {
    const real = await unlessCode('ENOENT', null, d.realpathNative(current))
    if (real !== null) return real
    if (dirname(current) === current) return path
  }
}

async function sameFile(path: string, target: string): Promise<boolean> {
  const [a, b] = await Promise.all([
    unlessCode('ENOENT', null, stat(path, { bigint: true })),
    unlessCode('ENOENT', null, stat(target, { bigint: true }))
  ])
  return a !== null && b !== null && a.dev === b.dev && a.ino === b.ino
}

/** The journal of hard-linked files in `dir`: name → target. Only Windows writes one. */
export async function linkedFiles(dir: string): Promise<Record<string, string>> {
  const file = join(dir, LEDGER)
  const text = await unlessCode('ENOENT', null, readFile(file, 'utf8'))
  if (text === null) return {}
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  const entries = isRecord(parsed) ? Object.entries(parsed) : null
  if (entries === null || entries.some(([, target]) => typeof target !== 'string')) {
    throw new Error(t('errors.link.journalDamaged', { path: file }))
  }
  return Object.fromEntries(entries.map(([name, target]) => [name, String(target)]))
}

function updateLedger(
  dir: string,
  change: (ledger: Record<string, string>) => Record<string, string>
): Promise<void> {
  return ledgerQueue.run(resolve(dir), async () => {
    const next = change(await linkedFiles(dir))
    await writeAtomically(join(dir, LEDGER), `${JSON.stringify(next, null, 2)}\n`, 0o644)
  })
}
