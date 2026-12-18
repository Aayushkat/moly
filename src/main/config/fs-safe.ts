import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import {
  chmod,
  copyFile,
  link,
  lstat,
  mkdir,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { hasCode, unlessCode } from '../errno'
import { within } from '../path-check'
import { platform } from '../platform'
import {
  ensureShared,
  kindOf,
  linkShared,
  linkState,
  linkedTarget,
  preserveEntry,
  unlinkShared
} from '../shared-link'

export const realpathOrSelf = async (path: string): Promise<string> =>
  (await unlessCode('ENOENT', null, realpath(path))) ?? resolve(path)

const UNRESOLVABLE = ['ENOENT', 'ELOOP'] as const

// Copies what src leads to. An inner link is kept, rewritten relative, only while it resolves
// inside src; any other link, a link that loops, and anything that is not a file or folder, is
// skipped. On Windows every inner link is skipped: a relative link needs Developer Mode, and a
// junction holds an absolute path that the callers' rename of the copy would leave behind. A src
// that leads nowhere, or loops, is skipped as a whole (''). Nothing is ever written over an
// existing entry.
export async function cpTree(
  src: string,
  dst: string,
  skip?: (name: string) => boolean
): Promise<{ skipped: string[] }> {
  const resolved = await unlessCode(UNRESOLVABLE, null, realpath(src))
  if (resolved === null) return { skipped: [''] }
  const root = resolved
  const skipped: string[] = []
  await copyEntry(root, dst, '')
  return { skipped }

  async function copyEntry(from: string, to: string, rel: string): Promise<void> {
    const info = await lstat(from)
    if (info.isSymbolicLink()) {
      const target = await unlessCode(UNRESOLVABLE, null, realpath(from))
      if (platform === 'mac' && target !== null && within(target, root)) {
        await symlink(relative(dirname(from), target) || '.', to)
      } else skipped.push(rel)
    } else if (info.isDirectory()) {
      await mkdir(to, { mode: 0o700 })
      for (const name of (await readdir(from)).sort()) {
        if (skip?.(name)) continue
        await copyEntry(join(from, name), join(to, name), rel ? `${rel}/${name}` : name)
      }
      await chmod(to, info.mode & 0o777)
    } else if (info.isFile()) {
      await copyFile(from, to, constants.COPYFILE_EXCL)
      await chmod(to, info.mode & 0o777)
    } else skipped.push(rel)
  }
}

// Like ensureShared, but an entry that is not Moly's link to target is replaced too: a link elsewhere
// goes, a real entry is preserved. Returns where anything was preserved, or null.
export async function placeLink(path: string, target: string): Promise<string | null> {
  const kind = await kindOf(target)
  if ((await linkState(path, target, kind)) !== 'other') return ensureShared(target, path, kind)
  const preserved =
    (await linkedTarget(path)) !== null
      ? await unlinkShared(path)
      : await preserveEntry(dirname(path), basename(path))
  await linkShared(target, path, kind)
  return preserved
}

// The content is complete before it appears under its name, and an existing entry is never replaced.
export async function writeIfMissing(
  dir: string,
  name: string,
  content: string | Buffer,
  mode: number
): Promise<void> {
  const draft = join(dir, `.${name}.${randomUUID()}.tmp`)
  try {
    await writeFile(draft, content, { mode: mode & 0o777 })
    await link(draft, join(dir, name))
  } catch (error) {
    if (!hasCode(error, 'EEXIST')) throw error
  } finally {
    await rm(draft, { force: true })
  }
}

export interface WalkEntry {
  path: string
  type: 'file' | 'dir' | 'symlink'
}

// Lists what lies under root without following links, so a loop cannot lead back into the walk.
export async function walk(
  root: string,
  opts: { maxDepth?: number; skip?: (name: string) => boolean; limit?: number } = {}
): Promise<WalkEntry[]> {
  const maxDepth = opts.maxDepth ?? 12
  const limit = opts.limit ?? Infinity
  const found: WalkEntry[] = []
  await visit(root, 1)
  return found

  async function visit(dir: string, depth: number): Promise<void> {
    const entries = await unlessCode('ENOENT', [], readdir(dir, { withFileTypes: true }))
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (found.length >= limit) return
      if (opts.skip?.(entry.name)) continue
      const path = join(dir, entry.name)
      if (entry.isSymbolicLink()) found.push({ path, type: 'symlink' })
      else if (entry.isDirectory()) {
        found.push({ path, type: 'dir' })
        if (depth < maxDepth) await visit(path, depth + 1)
      } else if (entry.isFile()) found.push({ path, type: 'file' })
    }
  }
}
