import { createHash, randomUUID } from 'node:crypto'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hasCode } from '../errno'

/**
 * Holds the right to update the CLI at `realPath` across every Moly run on this machine: a file in `folder`,
 * created only if absent and holding this holder's token. A file older than `staleAfterMs` was left by a run
 * that crashed and is taken over. Returns the release, which removes the file only while it is still ours,
 * or null while another run holds it.
 */
export async function takeUpdateLock(
  folder: string,
  realPath: string,
  staleAfterMs: number
): Promise<(() => Promise<void>) | null> {
  const key = createHash('sha256').update(realPath).digest('hex').slice(0, 16)
  const file = join(folder, `moly-cli-update-${key}.lock`)
  const token = randomUUID()
  const release = async (): Promise<void> => {
    if ((await holder(file)) === token) await rm(file, { force: true })
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await writeFile(file, token, { flag: 'wx', mode: 0o600 })
      return release
    } catch (error) {
      if (!hasCode(error, 'EEXIST')) throw error
    }
    const stale = await holder(file)
    const age = await stat(file).then(
      ({ mtimeMs }) => Date.now() - mtimeMs,
      (error: unknown) => {
        // Released between the two calls: the next attempt takes it.
        if (hasCode(error, 'ENOENT')) return Infinity
        throw error
      }
    )
    if (age < staleAfterMs) return null
    // Another run may have taken it over since; its fresh token is left alone.
    if ((await holder(file)) === stale) await rm(file, { force: true })
  }
  return null
}

async function holder(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8')
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return null
    throw error
  }
}
