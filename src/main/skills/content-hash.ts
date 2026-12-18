import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readlink, stat } from 'node:fs/promises'
import { relative } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { walk } from '../config/fs-safe'
import { atPath } from '../errno'

export const STAMP_FILE = '.molylab-skill.json'

// Running a skill's scripts regenerates bytecode, so only authored files count.
export const isIgnoredSkillEntry = (name: string): boolean =>
  name === '__pycache__' || name.endsWith('.pyc')

export async function hashSkillFolder(folder: string): Promise<string> {
  const info = await atPath(folder, stat(folder))
  if (!info.isDirectory()) throw new Error(t('skills.folderNotDirectory', { path: folder }))
  const entries = await walk(folder, { maxDepth: Infinity, skip: isIgnoredSkillEntry })
  const hash = createHash('sha256')
  const items = entries
    .map((entry) => ({ ...entry, name: relative(folder, entry.path) }))
    .filter((entry) => entry.type !== 'dir' && entry.name !== STAMP_FILE)
    .sort((a, b) => (a.name < b.name ? -1 : 1))
  for (const item of items) {
    const executable =
      item.type === 'file' && ((await atPath(item.path, lstat(item.path))).mode & 0o100) !== 0
    const digest = createHash('sha256')
      .update(item.type)
      .update(executable ? 'x' : '-')
    await atPath(
      item.path,
      (async () => {
        if (item.type === 'symlink') digest.update(await readlink(item.path))
        else for await (const chunk of createReadStream(item.path)) digest.update(chunk)
      })()
    )
    hash.update(`${item.name}\0${digest.digest('hex')}\0`)
  }
  return hash.digest('hex')
}
