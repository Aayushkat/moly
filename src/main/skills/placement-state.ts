import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { z } from 'zod'
import type { AgentKind, PlacementState, SkillTarget } from '../../shared/types'
import { atPath, fileFailed, hasCode, NO_FOLDER, UNREADABLE, unlessCode } from '../errno'
import { within } from '../path-check'
import { writeAtomically } from '../atomic-write'
import { SKIPPED_DIRS } from '../config/readers/skills'
import { hashSkillFolder, STAMP_FILE } from './content-hash'
import { suiteSkillFolders } from './discover'

export const SKILL_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/

export type StampedCopy = { name: string; folder: string }

export interface PlacementFacts {
  present: boolean
  isFolder: boolean
  stamp: { libraryHash: string; contentHash: string } | null
  folderHash: string | null
  libraryHash?: string
}

export function placementState(facts: PlacementFacts): PlacementState {
  if (!facts.present) return 'absent'
  if (!facts.isFolder || facts.stamp === null) return 'foreign'
  if (facts.libraryHash !== undefined && facts.folderHash === facts.libraryHash) return 'current'
  if (facts.folderHash !== facts.stamp.contentHash) return 'edited'
  return facts.libraryHash === undefined || facts.stamp.libraryHash === facts.libraryHash
    ? 'current'
    : 'outdated'
}

const stampSchema = z.object({
  name: z.string().regex(SKILL_NAME_PATTERN),
  libraryHash: z.string(),
  contentHash: z.string()
})

export function stampContent(name: string, libraryHash: string, contentHash: string): string {
  return JSON.stringify({ name, libraryHash, contentHash })
}

export async function readStamp(
  folder: string,
  name?: string
): Promise<{ name: string; libraryHash: string; contentHash: string } | null> {
  const file = join(folder, STAMP_FILE)
  const info = await atPath(file, unlessCode('ENOENT', null, lstat(file)))
  if (!info?.isFile()) return null
  const text = await atPath(file, readFile(file, 'utf8'))
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  const stamp = stampSchema.safeParse(data)
  if (!stamp.success || (name !== undefined && stamp.data.name !== name)) return null
  return stamp.data
}

// For a copy already classified current: a stamp naming the library hash for both sides is
// already right, so only an older stamp costs a folder hash before it is rewritten.
export async function restamp(folder: string, name: string, libraryHash: string): Promise<void> {
  const stamp = await readStamp(folder, name)
  if (!stamp || (stamp.libraryHash === libraryHash && stamp.contentHash === libraryHash)) return
  const contentHash = await hashSkillFolder(folder)
  if (stamp.libraryHash !== libraryHash || stamp.contentHash !== contentHash)
    await writeAtomically(join(folder, STAMP_FILE), stampContent(name, libraryHash, contentHash))
}

export async function classifyPlacement(
  skillsDir: string,
  name: string,
  libraryHash?: string,
  siblings: readonly SkillTarget[] = []
): Promise<PlacementState> {
  const path = await placementPath(skillsDir, name)
  return classifySkillFolder((await linkedCopy(path, siblings))?.folder ?? path, name, libraryHash)
}

export async function classifySkillFolder(
  folder: string,
  name: string,
  libraryHash?: string
): Promise<PlacementState> {
  const facts = await readPlacement(folder, name)
  return placementState({ ...facts, libraryHash })
}

export async function placementPath(
  skillsDir: string,
  name: string,
  copies?: readonly StampedCopy[]
): Promise<string> {
  const direct = join(skillsDir, name)
  if (await atPath(direct, unlessCode('ENOENT', null, lstat(direct)))) return direct
  for (const copy of copies ?? (await stampedCopies(skillsDir))) {
    if (copy.name === name) return copy.folder
  }
  return direct
}

async function readPlacement(
  folder: string,
  name: string
): Promise<Omit<PlacementFacts, 'libraryHash'>> {
  const info = await atPath(folder, unlessCode('ENOENT', null, lstat(folder)))
  const isFolder = info?.isDirectory() ?? false
  const stamp = isFolder ? await readStamp(folder, name) : null
  const folderHash = stamp === null ? null : await hashSkillFolder(folder)
  return {
    present: info !== null,
    isFolder,
    stamp,
    folderHash
  }
}

// A link into another target's skill folder of the same name in the same place is that skill
// turned on here; its state is the linked folder's. Moly follows links nowhere else and never
// makes them. A link under another name is not managed, though it still protects its folder.
export async function linkedCopy(
  path: string,
  siblings: readonly Pick<SkillTarget, 'vendor' | 'skillsDir'>[]
): Promise<{ folder: string; vendor: AgentKind } | null> {
  const info = await atPath(path, unlessCode('ENOENT', null, lstat(path)))
  if (!info?.isSymbolicLink() || !siblings.length) return null
  const folder = await resolvedPath(path)
  if (folder === null || !(await atPath(folder, lstat(folder))).isDirectory()) return null
  if (((await readStamp(folder))?.name ?? basename(folder)) !== basename(path)) return null
  for (const sibling of siblings) {
    const root = await resolvedPath(sibling.skillsDir)
    if (root !== null && folder !== root && within(folder, root))
      return { folder, vendor: sibling.vendor }
  }
  return null
}

export async function linkedFrom(
  folder: string,
  siblings: readonly SkillTarget[],
  leaving: ReadonlySet<string> = new Set()
): Promise<AgentKind | null> {
  const real = await resolvedPath(folder)
  if (real === null) return null
  for (const sibling of siblings) {
    const dir = sibling.skillsDir
    const entries = await atPath(
      dir,
      unlessCode('ENOENT', [], readdir(dir, { withFileTypes: true }))
    )
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isSymbolicLink() && !leaving.has(path) && (await resolvedPath(path)) === real)
        return sibling.vendor
    }
  }
  return null
}

export async function resolvedPath(path: string): Promise<string | null> {
  try {
    return await realpath(path)
  } catch (error) {
    if (NO_FOLDER.some((code) => hasCode(error, code))) return null
    throw fileFailed(path, error)
  }
}

export async function isSameFolder(a: string, b: string): Promise<boolean> {
  const real = await resolvedPath(a)
  return real !== null && real === (await resolvedPath(b))
}

export async function stampedCopies(skillsDir: string): Promise<StampedCopy[]> {
  const copies: StampedCopy[] = []
  await visit(skillsDir)
  return copies

  async function visit(dir: string): Promise<void> {
    const entries = await atPath(
      dir,
      unlessCode(
        dir === skillsDir ? 'ENOENT' : UNREADABLE,
        [],
        readdir(dir, { withFileTypes: true })
      )
    )
    if (dir !== skillsDir && (await suiteSkillFolders(dir, entries)).length > 0) return
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || SKIPPED_DIRS.has(entry.name))
        continue
      const folder = join(dir, entry.name)
      const stamp = await readStamp(folder).catch((error: unknown) => {
        if (error instanceof Error && UNREADABLE.some((code) => hasCode(error.cause, code)))
          return null
        throw error
      })
      if (stamp) copies.push({ name: stamp.name, folder })
      else await visit(folder)
    }
  }
}

export async function recordedPlacementState(
  state: PlacementState,
  skillsDir: string,
  recorded: boolean
): Promise<PlacementState> {
  if (
    state === 'absent' &&
    recorded &&
    (await atPath(skillsDir, unlessCode('ENOENT', null, lstat(skillsDir)))) === null
  )
    return 'outdated'
  return state
}
