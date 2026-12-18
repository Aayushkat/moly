import { stat, symlink } from 'node:fs/promises'
import { expect } from 'vitest'
import { onWindows } from './platform'

/** Asserts the permission bits on macOS; Windows keeps none, so there it checks nothing. */
export async function expectMode(path: string, mode: number): Promise<void> {
  if (onWindows) return
  expect((await stat(path)).mode & 0o777).toBe(mode)
}

/** A link to a folder: a symlink on macOS, a junction on Windows, which needs no Developer Mode. */
export function linkFolder(target: string, path: string): Promise<void> {
  return symlink(target, path, onWindows ? 'junction' : 'dir')
}
