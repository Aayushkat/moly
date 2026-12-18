import type { Dirent } from 'node:fs'
import { lstat, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { atPath, deleteFailed, unlessCode } from '../errno'
import type { AgentLogTarget } from '../agents/agent-log'

// A session's entries are named by its id alone or with one of these extensions.
const SESSION_SUFFIX = /^(?:\.jsonl?)?$/

interface Folder {
  path: string
  dev: number
  ino: number
}

type Owner = 'mine' | 'other' | 'unknown'

// The id a name starts with decides the owner; an unknown suffix on this id is never guessed at.
function ownerOf(name: string, id: string): Owner {
  const owner = /^[A-Za-z0-9_-]*/.exec(name)?.[0]
  if (owner !== id) return 'other'
  return SESSION_SUFFIX.test(name.slice(id.length)) ? 'mine' : 'unknown'
}

async function folderAt(path: string): Promise<Folder | null> {
  const stats = await atPath(path, unlessCode('ENOENT', null, lstat(path)), deleteFailed)
  if (stats?.isSymbolicLink()) throw new Error(t('errors.remove.foreignLink', { path }))
  return stats?.isDirectory() ? { path, dev: stats.dev, ino: stats.ino } : null
}

async function assertUnchanged(folders: Folder[]): Promise<void> {
  for (const folder of folders) {
    const { path } = folder
    const stats = await atPath(path, unlessCode('ENOENT', null, lstat(path)), deleteFailed)
    if (!stats?.isDirectory() || stats.dev !== folder.dev || stats.ino !== folder.ino)
      throw new Error(t('errors.remove.folderChanged', { path }))
  }
}

function entriesIn(folder: string): Promise<Dirent[]> {
  return atPath(
    folder,
    unlessCode('ENOENT', [], readdir(folder, { withFileTypes: true })),
    deleteFailed
  )
}

export async function deleteGrokSession(
  target: Extract<AgentLogTarget, { agent: 'grok' }>,
  o: { signal?: AbortSignal; deleted?: () => void }
): Promise<void> {
  const home = await folderAt(target.grokHome)
  const root = home && (await folderAt(join(home.path, 'sessions')))
  if (!home || !root) return
  const doomed: { path: string; parents: Folder[] }[] = []
  const unknown: string[] = []
  const scan = async (folder: Folder, parents: Folder[]): Promise<void> => {
    for (const entry of await entriesIn(folder.path)) {
      const path = join(folder.path, entry.name)
      const owner = ownerOf(entry.name, target.id)
      if (owner === 'mine') doomed.push({ path, parents })
      else if (owner === 'unknown') unknown.push(path)
      else if (parents.length === 2 && entry.isDirectory()) {
        const child = await folderAt(path)
        if (child) await scan(child, [...parents, child])
      }
    }
  }
  await scan(root, [home, root])
  for (const { path, parents } of doomed) {
    o.signal?.throwIfAborted()
    await assertUnchanged(parents)
    await atPath(path, rm(path, { recursive: true, force: true }), deleteFailed)
    o.deleted?.()
  }
  if (unknown.length > 0)
    throw new Error(t('errors.remove.grokUnknown', { paths: unknown.join(', ') }))
}
