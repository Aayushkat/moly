import { join } from 'node:path'
import { parseObject, readTextFile } from '../config/readers/common'

// Moly's settings reach Claude in the programmatic tier, which outranks the user's and the
// project's, so only an explicit false in those files keeps the feature off. A file that cannot be
// read or parsed counts as an opt-out: it may hold that false.
export async function claudePrecomputeAllowed(
  configDir: string,
  worktreePath: string
): Promise<boolean> {
  const files = [
    join(configDir, 'settings.json'),
    join(worktreePath, '.claude', 'settings.json'),
    join(worktreePath, '.claude', 'settings.local.json')
  ]
  const optedOut = await Promise.all(files.map(fileOptsOut))
  return !optedOut.some(Boolean)
}

async function fileOptsOut(file: string): Promise<boolean> {
  const read = await readTextFile(file)
  if ('missing' in read) return false
  if ('error' in read) return true
  const parsed = parseObject(read.text, file)
  return 'error' in parsed || parsed.value.precomputeCompactionEnabled === false
}
