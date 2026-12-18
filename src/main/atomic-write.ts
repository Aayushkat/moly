import { randomUUID } from 'node:crypto'
import { chmod, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { renameHeld } from './busy-file'
import { unlessCode } from './errno'

// A concurrent reader sees the old file or the new one, never a half-written one.
export async function writeAtomically(file: string, text: string, mode = 0o600): Promise<void> {
  const temporary = join(dirname(file), `.${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, text, { flag: 'wx', mode })
    await chmod(temporary, mode)
    await renameHeld(temporary, file)
  } finally {
    await unlessCode('ENOENT', undefined, unlink(temporary))
  }
}
