import type { Dirent } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { hasCode } from '../errno'
import type { DiskEntry, StorageFs } from './measure'

const BLOCK_BYTES = 512
const STAT_BATCH = 16

// Space on disk, not file length; links are counted as themselves and never followed.
export const diskFs: StorageFs = {
  async entries(dir) {
    let names
    try {
      names = await readdir(dir, { withFileTypes: true })
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return null
      throw error
    }
    const entries: DiskEntry[] = []
    for (let from = 0; from < names.length; from += STAT_BATCH) {
      const batch = await Promise.all(names.slice(from, from + STAT_BATCH).map(entryOf(dir)))
      for (const entry of batch) if (entry) entries.push(entry)
    }
    return entries
  }
}

function entryOf(dir: string): (name: Dirent) => Promise<DiskEntry | null> {
  return async (name: Dirent): Promise<DiskEntry | null> => {
    if (name.isDirectory()) return { name: name.name, kind: 'dir' }
    try {
      const stats = await lstat(join(dir, name.name))
      return {
        name: name.name,
        kind: stats.isSymbolicLink() ? 'link' : 'file',
        bytes: stats.blocks * BLOCK_BYTES,
        modifiedMs: stats.mtimeMs
      }
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return null
      throw error
    }
  }
}
