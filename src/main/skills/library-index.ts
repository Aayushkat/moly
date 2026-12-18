import { lstat, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { LocalizedError } from '../../shared/localized-error'
import {
  SKILL_UPDATE_MODES,
  SKILL_FLOW_KINDS,
  type SkillPreset,
  type SkillSource,
  type StoredSkillFlow,
  type SkillUpdateMode
} from '../../shared/types'
import { writeAtomically } from '../atomic-write'
import { atPath, unlessCode } from '../errno'

export interface LibraryEntry {
  source: SkillSource
  hash: string
  tags: string[]
  addedAt: string
  placements?: string[]
}

export interface LibraryIndex {
  version: 1
  presets?: SkillPreset[]
  skillFlows?: StoredSkillFlow[]
  updateMode?: SkillUpdateMode
  skills: Record<string, LibraryEntry>
}

const INDEX_FILE = '.library.json'

const sourceSchema: z.ZodType<SkillSource> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('folder'), path: z.string() }),
  z.object({ kind: z.literal('adopted'), path: z.string() }),
  z.object({ kind: z.literal('zip'), file: z.string() }),
  z.object({
    kind: z.literal('git'),
    url: z.string(),
    ref: z.string(),
    subpath: z.string(),
    commit: z.string()
  })
])

const entrySchema = z.object({
  source: sourceSchema,
  hash: z.string(),
  tags: z.array(z.string()),
  placements: z.array(z.string()).optional(),
  addedAt: z.string()
})

export const skillPresetSchema = z.object({
  id: z.string().min(1),
  name: z.string().refine((name) => name.trim().length > 0),
  skills: z.array(z.string())
})

export const skillFlowSchema = skillPresetSchema.extend({
  kind: z.enum(SKILL_FLOW_KINDS).optional()
})

function uniqueIds<T extends { id: string }>(items: T[]): boolean {
  return new Set(items.map((item) => item.id)).size === items.length
}

const indexSchema = z.object({
  version: z.literal(1),
  presets: z.array(skillPresetSchema).refine(uniqueIds).optional(),
  skillFlows: z.array(skillFlowSchema).refine(uniqueIds).optional(),
  updateMode: z.enum(SKILL_UPDATE_MODES).optional(),
  skills: z.record(z.string(), entrySchema)
})

// Callers get the parsed JSON itself, so a rewrite keeps its key order and any unknown fields.
function isIndex(value: unknown): value is LibraryIndex {
  return indexSchema.safeParse(value).success
}

export function libraryEntry(index: LibraryIndex, name: string): LibraryEntry {
  if (!Object.hasOwn(index.skills, name))
    throw new LocalizedError('skills.libraryMissing', { name })
  return index.skills[name]
}

export async function skillFolder(path: string): Promise<string> {
  const info = await atPath(path, lstat(path))
  if (info.isSymbolicLink()) throw new LocalizedError('skills.folderLinked', { path })
  if (!info.isDirectory()) throw new LocalizedError('skills.folderNotDirectory', { path })
  return path
}

export function libraryFolder(library: string, name: string): Promise<string> {
  return skillFolder(join(library, name))
}

export async function readLibraryIndex(library: string): Promise<LibraryIndex> {
  const file = join(library, INDEX_FILE)
  const entry = await atPath(file, unlessCode('ENOENT', null, lstat(file)))
  if (entry === null) return { version: 1, skills: {} }
  if (!entry.isFile()) throw new LocalizedError('skills.indexNotFile', { path: file })
  const text = await atPath(file, readFile(file, 'utf8'))
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new LocalizedError('skills.indexInvalid', { path: file })
  }
  if (!isIndex(data)) throw new LocalizedError('skills.indexInvalid', { path: file })
  return data
}

export async function writeLibraryIndex(library: string, index: LibraryIndex): Promise<void> {
  await readLibraryIndex(library)
  await mkdir(library, { recursive: true })
  const file = join(library, INDEX_FILE)
  await atPath(file, writeAtomically(file, `${JSON.stringify(index, null, 2)}\n`))
}

export async function recordSkillPlacement(
  library: string,
  name: string,
  dir: string,
  present: boolean
): Promise<void> {
  const index = await readLibraryIndex(library)
  const entry = Object.hasOwn(index.skills, name) ? index.skills[name] : undefined
  if (!entry) return
  const placements = new Set(entry.placements ?? [])
  if (present) placements.add(dir)
  else placements.delete(dir)
  entry.placements = [...placements]
  await writeLibraryIndex(library, index)
}
