import type { Dirent } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { SKIPPED_DIRS } from '../config/readers/skills'
import { SKILL_FILE } from '../../shared/project-skills'
import { atPath, unlessCode } from '../errno'

const MAX_DEPTH = 4
export const SKILL_MARKERS = [SKILL_FILE, 'skill.md']

export interface FoundSkill {
  folder: string
  file: string
}

export async function findSkills(
  root: string,
  skip: ReadonlySet<string> = new Set()
): Promise<FoundSkill[]> {
  const found: FoundSkill[] = []
  await visit(root, 1)
  return found

  async function visit(dir: string, depth: number): Promise<void> {
    const entries = await atPath(
      dir,
      unlessCode('ENOENT', [], readdir(dir, { withFileTypes: true }))
    )
    const marker = SKILL_MARKERS.find((name) =>
      entries.some((entry) => entry.isFile() && entry.name === name)
    )
    if (marker) {
      found.push({ folder: dir, file: join(dir, marker) })
      return
    }
    if (depth > MAX_DEPTH) return
    const folders = entries
      .filter(
        (entry) =>
          entry.isDirectory() && !SKIPPED_DIRS.has(entry.name) && !skip.has(join(dir, entry.name))
      )
      .sort((a, b) => a.name.localeCompare(b.name))
    for (const folder of folders) await visit(join(dir, folder.name), depth + 1)
  }
}

// lstat, not stat: a linked marker could point anywhere on disk.
export async function skillMarkerFile(folder: string): Promise<string | null> {
  for (const marker of SKILL_MARKERS) {
    const file = join(folder, marker)
    if ((await atPath(file, unlessCode('ENOENT', null, lstat(file))))?.isFile()) return file
  }
  return null
}

export async function hasSkillMarker(folder: string): Promise<boolean> {
  return (await skillMarkerFile(folder)) !== null
}

// A git checkout with skills one level down updates itself, so Moly reads only its top level and
// its skills' SKILL.md: it is never searched or hashed, only sized. A root SKILL.md is one more
// skill, counted only beside nested ones.
export async function suiteSkillFolders(
  folder: string,
  entries: readonly Dirent[]
): Promise<string[]> {
  if (!entries.some((entry) => entry.name === '.git' && entry.isDirectory())) return []
  const nested: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || SKIPPED_DIRS.has(entry.name)) continue
    const path = join(folder, entry.name)
    if (await hasSkillMarker(path)) nested.push(path)
  }
  return nested.length > 0 && (await hasSkillMarker(folder)) ? [folder, ...nested] : nested
}
