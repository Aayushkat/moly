import type { Dirent, Stats } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { PackSkill, SkillPack } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { isRecord } from '../../shared/record'
import { estimateTokens } from '../../shared/skill-tokens'
import { atPath, unlessCode } from '../errno'
import { isPlainName, within } from '../path-check'
import { readJsonObject } from '../config/readers/common'
import { loadInstalledPlugins } from '../config/readers/plugins'
import { findSkills, hasSkillMarker, suiteSkillFolders } from './discover'
import { hidden, suiteMembers, syncedFolder } from './foreign-skills'
import { treeSize } from './tree'
import { readStamp, resolvedPath } from './placement-state'
import { readLibraryIndex } from './library-index'
import { readSkillMeta } from './skill-meta'
import {
  assignSkills,
  familyAndSinglePacks,
  makePack,
  oncePerName,
  pluginVersions,
  sum,
  type Candidate
} from './packs'

export interface PackRoots {
  claude: string
  agents: string
  // Dates a stamped copy by when Moly added it to the library.
  library: string
}

interface Found {
  path: string
  real: string
}

interface Counted {
  pack: SkillPack
  reals: string[]
}

// Every path is resolved before it is read: anything whose real path leaves the scanned folders
// is never opened.
interface Scan {
  locate(path: string): Promise<Found | 'outside' | null>
  readAll(paths: readonly string[]): Promise<{ skills: PackSkill[]; reals: string[] }>
}

const listDir = async (dir: string): Promise<Dirent[]> =>
  atPath(dir, unlessCode('ENOENT', [], readdir(dir, { withFileTypes: true })))

const lstatOrNull = (path: string): Promise<Stats | null> =>
  atPath(path, unlessCode('ENOENT', null, lstat(path)))

// A cached plugin version never changes, and every git update renames files inside .git, so a
// pack folder whose own and top-level entries' mtimes are unchanged keeps its last size. This only
// spares the scans that follow a placement change; opening the Skills screen forgets it, since a
// change deeper inside a pack folder moves no top-level mtime.
const packFolderSizes = new Map<string, { stamp: string; size: number }>()

export const forgetPackSizes = (): void => packFolderSizes.clear()

async function packFolderSize(path: string): Promise<number> {
  const info = await lstatOrNull(path)
  if (!info?.isDirectory()) return treeSize(path)
  const entries = await atPath(path, unlessCode('ENOENT', [], readdir(path)))
  const mtimes = await Promise.all(
    entries.map(async (entry) => `${entry}:${(await lstatOrNull(join(path, entry)))?.mtimeMs}`)
  )
  const stamp = [info.mtimeMs, ...mtimes].join('/')
  const known = packFolderSizes.get(path)
  if (known?.stamp === stamp) return known.size
  const size = sum(await Promise.all(entries.map((entry) => treeSize(join(path, entry)))))
  packFolderSizes.set(path, { stamp, size })
  return size
}

const earliest = (times: readonly (number | null)[]): number | null => {
  const known = times.filter((time): time is number => time !== null)
  return known.length === 0 ? null : Math.min(...known)
}

// A folder is as old as its creation or, for a copy Moly stamped, the library entry it came from;
// a copy Moly refreshed is a new folder, so the earlier of the two is its install date.
async function folderDate(
  path: string,
  addedAt: ReadonlyMap<string, number>
): Promise<{ at: number | null; fromLibrary: boolean }> {
  const info = await lstatOrNull(path)
  const stamp = info?.isDirectory() ? await readStamp(path) : null
  return {
    at: earliest([info?.birthtimeMs || null, (stamp && addedAt.get(stamp.name)) ?? null]),
    fromLibrary: stamp !== null
  }
}

async function libraryDates(library: string): Promise<Map<string, number>> {
  const { skills } = await readLibraryIndex(library)
  return new Map(
    Object.entries(skills).flatMap(([name, entry]) => {
      const time = Date.parse(entry.addedAt)
      return Number.isNaN(time) ? [] : [[name, time] as const]
    })
  )
}

// A plugin is dated by its cache folder, since every update makes a new version folder; a suite
// or synced pack by its own folder; any other pack by its earliest skill.
async function dated(
  pack: SkillPack,
  cache: string,
  addedAt: ReadonlyMap<string, number>
): Promise<SkillPack> {
  const at = pack.source.lastIndexOf('@')
  const own =
    pack.kind === 'plugin'
      ? (
          await folderDate(
            join(cache, pack.source.slice(at + 1), pack.source.slice(0, at)),
            addedAt
          )
        ).at
      : pack.kind === 'suite' || pack.kind === 'synced'
        ? (await folderDate(pack.source, addedAt)).at
        : null
  const skills = await Promise.all(
    pack.skills.map(async (skill): Promise<PackSkill> => {
      const { at, fromLibrary } =
        pack.kind === 'plugin'
          ? { at: own, fromLibrary: false }
          : await folderDate(skill.path, addedAt)
      return {
        ...skill,
        ...(at !== null && { installedAt: at }),
        ...(fromLibrary && { fromLibrary })
      }
    })
  )
  const installedAt = own ?? earliest(skills.map((skill) => skill.installedAt ?? null))
  return { ...pack, skills, ...(installedAt !== null && { installedAt }) }
}

async function readPackSkill({ path, real }: Found): Promise<PackSkill> {
  const meta = await readSkillMeta(real, join(path, 'SKILL.md'))
  const name = meta.ok ? meta.name : basename(path)
  const description = meta.ok ? meta.description : ''
  return {
    name,
    description,
    path,
    size: await treeSize(real),
    estimatedTokens: estimateTokens(name, description),
    ...(!meta.ok && { error: meta.error })
  }
}

const unreadLink = (path: string): PackSkill => ({
  name: basename(path),
  description: '',
  path,
  size: 0,
  estimatedTokens: estimateTokens(basename(path), '')
})

async function scanWithin(folders: readonly string[]): Promise<Scan> {
  const roots = (await Promise.all(folders.map(resolvedPath))).filter(
    (real): real is string => real !== null
  )
  const locate = async (path: string): Promise<Found | 'outside' | null> => {
    const real = await resolvedPath(path)
    if (real === null) return null
    if (!roots.some((root) => within(real, root))) return 'outside'
    return (await hasSkillMarker(real)) ? { path, real } : null
  }
  return {
    locate,
    async readAll(paths) {
      const found = (await Promise.all(paths.map(locate))).filter(
        (entry): entry is Found => entry !== null && entry !== 'outside'
      )
      return {
        skills: await Promise.all(found.map(readPackSkill)),
        reals: found.map(({ real }) => real)
      }
    }
  }
}

async function pluginPacks(
  scan: Scan,
  claude: string,
  cache: string
): Promise<{ counted: Counted[]; error: string | null }> {
  const { plugins, error } = await loadInstalledPlugins(claude)
  const cacheReal = await resolvedPath(cache)
  if (cacheReal === null) return { counted: [], error }
  const counted: Counted[] = []
  for (const [id, installs] of Object.entries(plugins).sort(([a], [b]) => a.localeCompare(b))) {
    const at = id.lastIndexOf('@')
    const plugin = id.slice(0, at)
    const marketplace = id.slice(at + 1)
    if (at <= 0 || !isPlainName(plugin) || !isPlainName(marketplace)) continue
    const folder = join(cache, marketplace, plugin)
    const real = await resolvedPath(folder)
    if (real === null || !within(real, cacheReal)) continue
    const cached = (await listDir(folder))
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
    const versions = pluginVersions(installs, cached)
    if (!versions) continue
    const active = join(folder, versions.active)
    const { skills, reals } = await scan.readAll(
      (await findSkills(join(active, 'skills'))).map((found) => found.folder)
    )
    if (skills.length === 0) continue
    const pack = makePack({
      id: `plugin:${id}`,
      kind: 'plugin',
      name: plugin,
      source: id,
      skills,
      size: sum(
        await Promise.all(
          [versions.active, ...versions.inUse].map((version) =>
            packFolderSize(join(folder, version))
          )
        )
      ),
      oldVersionsSize: sum(
        await Promise.all(versions.old.map((version) => packFolderSize(join(folder, version))))
      )
    })
    counted.push({ pack, reals })
  }
  return { counted, error }
}

async function suitePack(scan: Scan, path: string, folders: readonly string[]): Promise<Counted> {
  const { skills, reals } = await scan.readAll(folders)
  const pack = makePack({
    id: `suite:${path}`,
    kind: 'suite',
    name: basename(path),
    source: path,
    skills,
    size: await packFolderSize(path)
  })
  return { pack, reals }
}

async function syncedPack(scan: Scan, synced: string): Promise<Counted> {
  const { skills, reals } = await scan.readAll(
    (await findSkills(synced))
      .map(({ folder }) => folder)
      .filter((folder) => folder !== synced && !hidden(folder, synced))
  )
  const pack = makePack({
    id: 'synced',
    kind: 'synced',
    name: t('skills.synced'),
    source: synced,
    skills: oncePerName(skills),
    size: await treeSize(synced)
  })
  return { pack, reals }
}

// skills.sh records each skill it installed in ~/.agents/.skill-lock.json with its source repository.
async function skillsShSources(
  scan: Scan,
  agents: string,
  agentsSkills: string
): Promise<{ sources: Map<string, string>; error: string | null }> {
  const lock = await readJsonObject(join(agents, '.skill-lock.json'))
  const sources = new Map<string, string>()
  if ('error' in lock) return { sources, error: lock.error }
  if ('missing' in lock || !isRecord(lock.value['skills'])) return { sources, error: null }
  for (const [name, entry] of Object.entries(lock.value['skills'])) {
    if (!isPlainName(name) || !isRecord(entry) || typeof entry['source'] !== 'string') continue
    const found = await scan.locate(join(agentsSkills, name))
    if (found !== null && found !== 'outside') sources.set(found.real, entry['source'])
  }
  return { sources, error: null }
}

// An unreadable plugin registry or skills.sh lock is reported beside the packs, never thrown.
export async function readSkillPacks(
  roots: PackRoots
): Promise<{ packs: SkillPack[]; errors: string[] }> {
  const claudeSkills = join(roots.claude, 'skills')
  const agentsSkills = join(roots.agents, 'skills')
  const cache = join(roots.claude, 'plugins', 'cache')
  const scan = await scanWithin([claudeSkills, agentsSkills, cache])
  const { counted, error: pluginsError } = await pluginPacks(scan, roots.claude, cache)
  const folders: { path: string; skillsDir: string }[] = []
  const links: { path: string; skillsDir: string }[] = []
  const suiteReals = new Set<string>()
  const syncedReals = new Set<string>()
  for (const skillsDir of [claudeSkills, agentsSkills]) {
    const entries = (await listDir(skillsDir)).filter((entry) => !entry.name.startsWith('.'))
    const suites: string[] = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const path = join(skillsDir, entry.name)
      const members = await suiteSkillFolders(path, await listDir(path))
      if (members.length === 0) continue
      suites.push(path)
      const key = (await resolvedPath(path)) ?? path
      if (suiteReals.has(key)) continue
      suiteReals.add(key)
      counted.push(await suitePack(scan, path, members))
    }
    const synced = await syncedFolder(skillsDir, entries, [claudeSkills])
    if (synced !== null) {
      const real = (await resolvedPath(synced)) ?? synced
      if (!syncedReals.has(real)) {
        syncedReals.add(real)
        counted.push(await syncedPack(scan, synced))
      }
    }
    const claimed = new Set([
      ...suites,
      ...(synced === null ? [] : [synced]),
      ...(await suiteMembers(skillsDir, entries, suites))
    ])
    for (const { folder } of await findSkills(skillsDir, claimed)) {
      if (folder !== skillsDir && !hidden(folder, skillsDir))
        folders.push({ path: folder, skillsDir })
    }
    for (const entry of entries) {
      const path = join(skillsDir, entry.name)
      if (entry.isSymbolicLink() && !claimed.has(path)) links.push({ path, skillsDir })
    }
  }

  const candidates: Candidate[] = []
  for (const { path, skillsDir } of [...folders, ...links]) {
    const found = await scan.locate(path)
    if (found !== null)
      candidates.push({ path, skillsDir, real: found === 'outside' ? null : found.real })
  }
  const lock = await skillsShSources(scan, roots.agents, agentsSkills)
  const { bySource, remaining } = assignSkills(
    candidates,
    new Set(counted.flatMap(({ reals }) => reals)),
    lock.sources
  )
  const read = (candidate: Candidate): Promise<PackSkill> =>
    candidate.real === null
      ? Promise.resolve(unreadLink(candidate.path))
      : readPackSkill({ path: candidate.path, real: candidate.real })
  const skillsSh = await Promise.all(
    [...bySource]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(async ([source, members]) =>
        makePack({
          id: `skillssh:${source}`,
          kind: 'skillssh',
          name: source,
          source,
          skills: await Promise.all(members.map(read))
        })
      )
  )
  const rest = await Promise.all(
    remaining.map(async (candidate) => ({
      skill: await read(candidate),
      skillsDir: candidate.skillsDir
    }))
  )
  const packs = [...counted.map(({ pack }) => pack), ...skillsSh, ...familyAndSinglePacks(rest)]
  const addedAt = await libraryDates(roots.library)
  return {
    packs: await Promise.all(packs.map((pack) => dated(pack, cache, addedAt))),
    errors: [pluginsError, lock.error].filter((error): error is string => error !== null)
  }
}
