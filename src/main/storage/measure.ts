import { join } from 'node:path'
import { STORAGE_KEYS, type StorageKey } from '../../shared/storage'

// A link is listed as itself and never followed.
export type DiskEntry =
  | { name: string; kind: 'dir' }
  | { name: string; kind: 'file' | 'link'; bytes: number; modifiedMs: number }

// Read-only on purpose: measuring never changes a folder it looks at.
export interface StorageFs {
  // Null when the folder does not exist.
  entries(dir: string): Promise<DiskEntry[] | null>
}

export interface Measurement {
  bytes: Partial<Record<StorageKey, number>>
  // A kind that could not be read is left out of bytes; the rest are still measured.
  errors: unknown[]
}

// One folder is read at a time so a huge tree never floods the thread pool or the event loop.
export async function folderBytes(fs: StorageFs, root: string): Promise<number> {
  const pending = [root]
  let total = 0
  for (let dir = pending.pop(); dir !== undefined; dir = pending.pop()) {
    for (const entry of (await fs.entries(dir)) ?? []) {
      if (entry.kind === 'dir') pending.push(join(dir, entry.name))
      else total += entry.bytes
    }
  }
  return total
}

export async function measureStorage(
  fs: StorageFs,
  folders: Record<StorageKey, readonly string[]>
): Promise<Measurement> {
  const measurement: Measurement = { bytes: {}, errors: [] }
  for (const key of STORAGE_KEYS) {
    try {
      let total = 0
      for (const dir of folders[key]) total += await folderBytes(fs, dir)
      measurement.bytes[key] = total
    } catch (error) {
      measurement.errors.push(error)
    }
  }
  return measurement
}
