import type { Dirent } from 'node:fs'
import { lstat, readdir, readlink, realpath } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import type {
  AgentKind,
  ForeignSkill,
  PlacementState,
  SkillSuite,
  SkillTarget,
  SyncedSkill
} from '../../shared/types'
import { atPath, unlessCode } from '../errno'
import { within } from '../path-check'
import { findSkills, hasSkillMarker, suiteSkillFolders } from './discover'
import {
  classifySkillFolder,
  isSameFolder,
  linkedCopy,
  resolvedPath,
  stampedCopies,
  type StampedCopy
} from './placement-state'
import { hashSkillFolder } from './content-hash'
import { readSkillMeta } from './skill-meta'
import { MAX_ADOPT_BYTES } from '../../shared/numbers'
import { treeSize } from './tree'

// Claude keeps the skills it syncs from claude.ai in synced/<account>/; they are never Moly's.
// A synced/ folder in another target is Claude's only when it is the same folder on disk;
// otherwise it is an ordinary folder.
// A synced folder with its own SKILL.md is an ordinary skill.
const SYNCED_FOLDER = 'synced'

interface NotManaged {
  foreign: ForeignSkill[]
  suites: SkillSuite[]
  synced: SyncedSkill[]
}

export const hidden = (folder: string, root: string): boolean =>
  relative(root, folder)
    .split(sep)
    .some((segment) => segment.startsWith('.'))

export async function syncedFolder(
  skillsDir: string,
  entries: readonly Dirent[],
  claudeSkillsDirs: readonly string[]
): Promise<string | null> {
  if (!entries.some((entry) => entry.isDirectory() && entry.name === SYNCED_FOLDER)) return null
  const path = join(skillsDir, SYNCED_FOLDER)
  if (await hasSkillMarker(path)) return null
  for (const dir of claudeSkillsDirs)
    if (dir === skillsDir || (await isSameFolder(path, join(dir, SYNCED_FOLDER)))) return path
  return null
}

export async function readForeignSkills(
  skillsDir: string,
  vendor: AgentKind,
  states: Record<string, PlacementState>,
  copies?: readonly StampedCopy[],
  siblings: readonly Pick<SkillTarget, 'vendor' | 'skillsDir'>[] = []
): Promise<NotManaged> {
  const entries = (
    await atPath(skillsDir, unlessCode('ENOENT', [], readdir(skillsDir, { withFileTypes: true })))
  )
    .filter((entry) => !entry.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name))
  const suites = await readSuites(skillsDir, entries)
  const claudeSkillsDirs = [
    ...(vendor === 'claude' ? [skillsDir] : []),
    ...siblings.filter((sibling) => sibling.vendor === 'claude').map((sibling) => sibling.skillsDir)
  ]
  const syncedPath = await syncedFolder(skillsDir, entries, claudeSkillsDirs)
  const synced = syncedPath ? await readSynced(syncedPath) : []
  const claimed = new Set([
    ...suites.map((suite) => suite.path),
    ...(syncedPath ? [syncedPath] : []),
    ...(await suiteMembers(
      skillsDir,
      entries,
      suites.map((suite) => suite.path)
    ))
  ])
  const foreign: ForeignSkill[] = []
  const managedFolders = new Set(
    (copies ?? (await stampedCopies(skillsDir))).map((copy) => copy.folder)
  )
  for (const { folder } of await findSkills(skillsDir, claimed)) {
    if (folder === skillsDir || managedFolders.has(folder) || hidden(folder, skillsDir)) continue
    const name = relative(skillsDir, folder)
    const top = name.split(sep)[0]
    if (Object.hasOwn(states, top) && states[top] !== 'foreign') continue
    const meta = await readSkillMeta(folder)
    if ((await classifySkillFolder(folder, meta.ok ? meta.name : name)) !== 'foreign') continue
    const oversized = meta.ok && (await treeSize(folder)) > MAX_ADOPT_BYTES
    foreign.push({
      name: meta.ok ? meta.name : name,
      description: meta.ok ? meta.description : meta.error,
      path: folder,
      ...(meta.ok ? { key: name, hash: await hashSkillFolder(folder) } : {}),
      ...(oversized ? { oversized } : {})
    })
  }
  const listed = new Set(foreign.map((skill) => skill.path))
  for (const entry of entries) {
    const path = join(skillsDir, entry.name)
    if (listed.has(path) || claimed.has(path)) continue
    if (entry.isSymbolicLink()) {
      if (!(await linkedCopy(path, siblings))) foreign.push(await linkSkill(path))
    } else if (states[entry.name] === 'foreign') {
      foreign.push({ name: entry.name, description: '', path })
    }
  }
  return { foreign, suites, synced }
}

export async function readPlainSkills(dir: string): Promise<ForeignSkill[]> {
  const skills: ForeignSkill[] = []
  for (const { folder } of await findSkills(dir)) {
    if (folder === dir || hidden(folder, dir)) continue
    const key = relative(dir, folder)
    const meta = await readSkillMeta(folder)
    skills.push({
      name: meta.ok ? meta.name : key,
      description: meta.ok ? meta.description : meta.error,
      path: folder,
      ...(meta.ok ? { key } : {})
    })
  }
  return skills
}

async function linkSkill(path: string): Promise<ForeignSkill> {
  const meta = await readSkillMeta(path)
  return {
    name: basename(path),
    description: meta.ok ? meta.description : '',
    path,
    link: resolve(dirname(path), await atPath(path, readlink(path)))
  }
}

async function readSuites(skillsDir: string, entries: readonly Dirent[]): Promise<SkillSuite[]> {
  const suites: SkillSuite[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const path = join(skillsDir, entry.name)
    const count = (
      await suiteSkillFolders(path, await atPath(path, readdir(path, { withFileTypes: true })))
    ).length
    if (count > 0) suites.push({ name: entry.name, path, count })
  }
  return suites
}

// Top-level links into a suite, and folders whose SKILL.md links into one, are how a suite
// installs its skills; they belong to its row.
export async function suiteMembers(
  skillsDir: string,
  entries: readonly Dirent[],
  suites: readonly string[]
): Promise<string[]> {
  if (!suites.length) return []
  const roots = await Promise.all(suites.map((suite) => atPath(suite, realpath(suite))))
  const members: string[] = []
  for (const entry of entries) {
    const path = join(skillsDir, entry.name)
    const pointer = entry.isSymbolicLink()
      ? path
      : entry.isDirectory()
        ? join(path, 'SKILL.md')
        : null
    if (pointer === null) continue
    if (!(await atPath(pointer, unlessCode('ENOENT', null, lstat(pointer))))?.isSymbolicLink())
      continue
    const real = await resolvedPath(pointer)
    if (real !== null && roots.some((root) => within(real, root))) members.push(path)
  }
  return members
}

async function readSynced(folder: string): Promise<SyncedSkill[]> {
  const byName = new Map<string, SyncedSkill>()
  for (const skill of await readPlainSkills(folder)) {
    const seen = byName.get(skill.name)
    if (seen) seen.copies++
    else byName.set(skill.name, { ...skill, copies: 1 })
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}
