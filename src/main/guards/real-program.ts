import { accessSync, constants, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'

// Fields as sh splits PATH on ':': an empty field is the current folder, a trailing ':' adds none.
function pathFolders(pathValue: string): string[] {
  const folders = pathValue.split(':')
  if (folders.at(-1) === '') folders.pop()
  return folders.map((folder) => folder || '.')
}

/**
 * The first executable regular file called `name` in a PATH folder other than `ownDir` (the
 * launchers' own folder, by real path), as `<real folder>/<name>`; null when there is none.
 */
export function findReal(name: string, pathValue: string, ownDir: string): string | null {
  for (const folder of pathFolders(pathValue)) {
    let real: string
    try {
      real = realpathSync(folder)
    } catch {
      continue
    }
    if (real === ownDir) continue
    const candidate = join(real, name)
    try {
      if (!statSync(candidate).isFile()) continue
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      continue
    }
  }
  return null
}
