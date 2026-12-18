import { chmod, lstat, mkdtemp, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { removeFolder } from '../busy-file'
import { atPath, unlessCode } from '../errno'
import { sum } from './packs'

export async function writableFolders(folder: string): Promise<void> {
  const info = await atPath(folder, unlessCode('ENOENT', null, lstat(folder)))
  if (!info?.isDirectory()) return
  await atPath(folder, chmod(folder, (info.mode & 0o777) | 0o700))
  for (const entry of await atPath(folder, readdir(folder, { withFileTypes: true }))) {
    if (entry.isDirectory()) await writableFolders(join(folder, entry.name))
  }
}

// Copied skills can carry read-only folders, which rm cannot empty until they are writable again.
export async function removeTree(path: string): Promise<void> {
  await writableFolders(path)
  await atPath(path, removeFolder(path))
}

export async function withTempDir<T>(
  parent: string,
  prefix: string,
  work: (dir: string) => Promise<T>
): Promise<T> {
  const dir = await atPath(parent, mkdtemp(join(parent, prefix)))
  try {
    return await work(dir)
  } finally {
    await removeTree(dir)
  }
}

// Sizes come from lstat alone, so a link inside the tree is never followed.
export async function treeSize(path: string): Promise<number> {
  const info = await atPath(path, unlessCode('ENOENT', null, lstat(path)))
  if (info?.isFile()) return info.size
  if (!info?.isDirectory()) return 0
  const entries = await atPath(path, unlessCode('ENOENT', [], readdir(path)))
  return sum(await Promise.all(entries.map((entry) => treeSize(join(path, entry)))))
}
