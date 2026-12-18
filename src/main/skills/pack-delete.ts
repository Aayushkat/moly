import { randomUUID } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { lstat, readdir, stat } from 'node:fs/promises'
import { basename, dirname, join, normalize } from 'node:path'
import type {
  AppState,
  DeletedPack,
  PackDeletionItem,
  PackDeletionPlan,
  PackRef
} from '../../shared/types'
import { isRecord } from '../../shared/record'
import { messageOf } from '../../shared/errors'
import { t } from '../../renderer/src/strings/t'
import { NO_FOLDER, atPath, exists, unlessCode } from '../errno'
import { paths } from '../paths'
import { setRootsFor } from '../config/own-set'
import { realpathOrSelf } from '../config/fs-safe'
import { writeAtomically } from '../atomic-write'
import { isPlainName, within } from '../path-check'
import { parseObject, readJsonObject, readTextFile } from '../config/readers/common'
import { installedPluginsPath } from '../config/readers/plugins'
import { putBackFromTrash, type TrashMove } from '../trash'
import { hasSkillMarker } from './discover'
import { insertMember, removeMember, type RemovedMember } from './json-text'
import { sum } from './packs'
import { pluginCacheFolder } from './plugin-cache'
import { readStamp, resolvedPath } from './placement-state'
import { skillTargetPlace, skillTargets } from './targets'
import { treeSize } from './tree'

export interface DeleteRoots {
  home: string
  claude: string
  agents: string
  // Claude folders of spaces with their own set; each keeps its own plugin registry and settings.
  claudeSets: string[]
  // Skills folders of every space and project; a project's folder names its repository.
  places: { skillsDir: string; repository: string | null }[]
  // Each project's .claude folder, whose settings can turn a plugin on for the repository.
  projects: { claude: string; repository: string }[]
}

export function deleteRootsFor(state: AppState): DeleteRoots {
  return {
    home: paths.realHome(),
    claude: paths.claudeBase(),
    agents: paths.agentsBase(),
    claudeSets: state.spaces.flatMap((space) => setRootsFor(space)?.claude ?? []),
    places: skillTargets(state)
      .filter(({ scope }) => scope.kind !== 'base')
      .map((target) => ({
        skillsDir: target.skillsDir,
        repository: target.scope.kind === 'project' ? skillTargetPlace(state, target).label : null
      })),
    projects: state.projects.map(({ name, repoPath }) => ({
      claude: join(repoPath, '.claude'),
      repository: name
    }))
  }
}

// One key of a JSON file Delete removes, such as a plugin's entry in Claude's registry.
interface JsonKey {
  file: string
  group: string
  key: string
}

interface RemovedKey extends JsonKey {
  removed: RemovedMember
  // The file's text right after this Delete; a later Delete that finds the file in exactly this
  // text shares this Delete's key order.
  after: string
}

interface Plan extends Omit<PackDeletionPlan, 'home'> {
  keys: JsonKey[]
}

interface Trashed {
  moves: TrashMove[]
  keys: RemovedKey[]
  projects: DeleteRoots['projects']
  skipped: Set<string>
}

const listDir = (dir: string): Promise<Dirent[]> =>
  atPath(dir, unlessCode(NO_FOLDER, [], readdir(dir, { withFileTypes: true })))

async function readKey({ file, group, key }: JsonKey): Promise<{
  text: string
  entries: Record<string, unknown> | null
}> {
  const read = await readTextFile(file)
  if ('error' in read) throw new Error(read.error)
  const text = 'text' in read ? read.text : ''
  const parsed = text === '' ? { value: {} } : parseObject(text, file)
  if ('error' in parsed) throw new Error(parsed.error)
  const entries = parsed.value[group]
  return {
    text,
    entries: isRecord(entries) && Object.hasOwn(entries, key) ? entries : null
  }
}

// The write lands on the file a link leads to and keeps its permissions, so a settings file kept
// in a dotfiles repository stays linked.
async function writeText(file: string, text: string): Promise<void> {
  const target = await realpathOrSelf(file)
  const info = await atPath(target, unlessCode('ENOENT', null, stat(target)))
  await atPath(file, writeAtomically(target, text, (info?.mode ?? 0o644) & 0o777))
}

// A key Delete removed after another from the same file shares that Delete's order of keys, so Put
// back finds the neighbours of both in either order.
async function removeKey(key: JsonKey, earlier: readonly RemovedKey[]): Promise<RemovedKey | null> {
  const { text, entries } = await readKey(key)
  if (entries === null) return null
  const edited = removeMember(text, key.group, key.key)
  if (!edited) return null
  const [after, removed] = edited
  const previous = earlier.find(
    (other) => other.file === key.file && other.group === key.group && other.after === text
  )
  const order = previous?.removed.order.includes(key.key) ? previous.removed.order : removed.order
  await writeText(key.file, after)
  return { ...key, removed: { ...removed, order }, after }
}

async function restoreKey(removed: RemovedKey): Promise<void> {
  const { text } = await readKey(removed)
  const restored = insertMember(text, removed.group, removed.key, removed.removed)
  if (restored === null) throw new Error(t('skills.putBackFileChanged', { path: removed.file }))
  if (restored !== text) await writeText(removed.file, restored)
}

const present = async (keys: readonly JsonKey[]): Promise<JsonKey[]> =>
  (await Promise.all(keys.map(async (key) => ((await readKey(key)).entries ? [key] : [])))).flat()

// A plugin is uninstalled from Base and every own set, which share one plugin cache, and turned
// off in every project; a project's shared settings are committed with its code.
async function pluginPlan(roots: DeleteRoots, pluginId: string): Promise<Plan> {
  const found = await pluginCacheFolder(roots.claude, pluginId)
  const items = found
    ? [{ path: found.folder, size: await treeSize(found.folder), link: false }]
    : []
  const enabledIn = (file: string): JsonKey => ({ file, group: 'enabledPlugins', key: pluginId })
  const keys = await present([
    ...[roots.claude, ...roots.claudeSets].flatMap((claude) => [
      { file: installedPluginsPath(claude), group: 'plugins', key: pluginId },
      enabledIn(join(claude, 'settings.json'))
    ]),
    ...roots.projects.flatMap(({ claude }) => [
      enabledIn(join(claude, 'settings.json')),
      enabledIn(join(claude, 'settings.local.json'))
    ])
  ])
  const repositories = roots.projects.flatMap(({ claude, repository }) =>
    keys.some(({ file }) => file === join(claude, 'settings.json')) ? [repository] : []
  )
  return { items, size: sum(items.map(({ size }) => size)), repositories, keys }
}

const withoutTrailingSlash = (path: string): string => path.replace(/\/+$/, '') || path

// Claude's synced skills are never deleted, however the pack was named. A synced folder with its
// own SKILL.md is an ordinary skill.
async function refuseSynced(claudeSkills: string, paths: readonly string[]): Promise<void> {
  const synced = join(claudeSkills, 'synced')
  if (await hasSkillMarker(synced)) return
  const realSynced = await resolvedPath(synced)
  for (const path of paths) {
    const real = await resolvedPath(path)
    if (within(path, synced) || (realSynced !== null && real !== null && within(real, realSynced)))
      throw new Error(t('skills.deleteSynced'))
  }
}

const namedFolders = (pack: PackRef): string[] =>
  (pack.kind === 'suite' ? [pack.source] : pack.skills.map(({ path }) => path)).map(
    withoutTrailingSlash
  )

// The renderer names the pack's folders, so each must sit inside Base's skills folders, with no
// link on the way out of them; a suite is one folder directly in them.
async function checkInside(
  pack: PackRef,
  seeds: readonly string[],
  baseDirs: readonly string[]
): Promise<void> {
  const realDirs = await Promise.all(baseDirs.map(resolvedPath))
  for (const path of seeds) {
    const parent = await resolvedPath(dirname(path))
    const inside =
      normalize(path) === path &&
      parent !== null &&
      baseDirs.some(
        (dir, index) =>
          path !== dir &&
          within(path, dir) &&
          within(parent, realDirs[index] ?? dir) &&
          (pack.kind !== 'suite' || dirname(path) === dir)
      )
    if (!inside) throw new Error(t('skills.deleteOutside', { path }))
  }
}

// Folders go with every link that leads into them; skills not in a suite are also found by name
// in every place, since a place turns a skill on by its name. A project's own skill can share
// that name, so there only a copy Moly stamped as this skill counts. A skills.sh pack owns only
// its folders and the links into them: a real folder of the same name anywhere else is the
// user's own.
async function skillPlan(roots: DeleteRoots, pack: PackRef): Promise<Plan> {
  const claudeSkills = join(roots.claude, 'skills')
  const baseDirs = [claudeSkills, join(roots.agents, 'skills')]
  const dirs = [...baseDirs.map((skillsDir) => ({ skillsDir, repository: null })), ...roots.places]
  const seeds = namedFolders(pack)
  await refuseSynced(claudeSkills, seeds)
  await checkInside(pack, seeds, baseDirs)
  const byName = pack.kind !== 'skillssh'
  const names =
    pack.kind === 'suite'
      ? new Set<string>()
      : new Set(pack.skills.flatMap(({ name, path }) => [name, basename(path)]).filter(isPlainName))
  // A place whose skills folder leads into another one would list the same entry twice.
  const seen = new Set<string>()
  const firstSighting = async (path: string): Promise<boolean> => {
    const key = join((await resolvedPath(dirname(path))) ?? dirname(path), basename(path))
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }
  const folders: string[] = []
  const reals: string[] = []
  const addFolder = async (path: string, isCopy: () => Promise<boolean>): Promise<void> => {
    const info = await atPath(path, unlessCode(NO_FOLDER, null, lstat(path)))
    const real = info?.isDirectory() ? await resolvedPath(path) : null
    if (real === null || reals.some((root) => within(real, root))) return
    if (!(await isCopy())) return
    if (!(await firstSighting(path))) return
    folders.push(path)
    reals.push(real)
  }
  for (const seed of seeds) await addFolder(seed, async () => true)
  for (const { skillsDir, repository } of dirs)
    for (const name of byName ? names : []) {
      const path = join(skillsDir, name)
      await addFolder(
        path,
        async () =>
          (await hasSkillMarker(path)) &&
          (repository === null || (await readStamp(path, name)) !== null)
      )
    }
  const links: string[] = []
  for (const { skillsDir, repository } of dirs) {
    const entries = (await listDir(skillsDir)).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (!entry.isSymbolicLink()) continue
      const path = join(skillsDir, entry.name)
      const real = await resolvedPath(path)
      const leadsIn = real !== null && reals.some((root) => within(real, root))
      const named = byName && repository === null && names.has(entry.name)
      if ((named || leadsIn) && (await firstSighting(path))) links.push(path)
    }
  }
  await refuseSynced(claudeSkills, [...links, ...folders])
  const items: PackDeletionItem[] = [
    ...links.map((path) => ({ path, size: 0, link: true })),
    ...(await Promise.all(
      folders.map(async (path) => ({ path, size: await treeSize(path), link: false }))
    ))
  ]
  const repositories = [
    ...new Set(
      dirs.flatMap(({ skillsDir, repository }) =>
        repository !== null && items.some(({ path }) => within(path, skillsDir)) ? [repository] : []
      )
    )
  ]
  return {
    items,
    size: sum(items.map(({ size }) => size)),
    repositories,
    keys: pack.kind === 'skillssh' ? await lockKeys(roots.agents, pack.source, folders) : []
  }
}

// skills.sh keys its lock file by the skill's folder name in ~/.agents/skills.
async function lockKeys(
  agents: string,
  source: string,
  folders: readonly string[]
): Promise<JsonKey[]> {
  const file = join(agents, '.skill-lock.json')
  const read = await readJsonObject(file)
  if ('error' in read) throw new Error(read.error)
  const skills = 'missing' in read ? undefined : read.value['skills']
  if (!isRecord(skills)) return []
  const agentsSkills = join(agents, 'skills')
  return Object.entries(skills)
    .filter(
      ([name, entry]) =>
        isRecord(entry) && entry['source'] === source && folders.includes(join(agentsSkills, name))
    )
    .map(([key]) => ({ file, group: 'skills', key }))
}

async function planFor(roots: DeleteRoots, pack: PackRef): Promise<Plan> {
  if (pack.kind === 'synced') throw new Error(t('skills.deleteSynced'))
  return pack.kind === 'plugin' ? pluginPlan(roots, pack.source) : skillPlan(roots, pack)
}

// What is restored leaves `done`, so a put-back that stops part way can be tried again. Items inside
// a project whose folder is gone are skipped and the project is named. The folders come back first,
// then every JSON file is tried before the first failure is thrown.
async function restore(done: Trashed): Promise<void> {
  for (const { claude, repository } of done.projects) {
    const root = dirname(claude)
    if (await exists(root)) continue
    const inside = (path: string): boolean => within(path, root)
    const before = done.moves.length + done.keys.length
    done.moves = done.moves.filter(({ from }) => !inside(from))
    done.keys = done.keys.filter(({ file }) => !inside(file))
    if (done.moves.length + done.keys.length < before) done.skipped.add(repository)
  }
  await putBackFromTrash(done.moves)
  let failure: unknown
  for (const key of [...done.keys].reverse()) {
    try {
      await restoreKey(key)
      done.keys.splice(done.keys.indexOf(key), 1)
    } catch (error) {
      failure ??= error
    }
  }
  if (failure !== undefined) throw failure
}

// Delete moves links before the folders they lead into and edits the JSON files last; a failure
// part way puts back what already moved. Put back is offered for as long as Moly runs.
export function packDeletion(
  roots: () => DeleteRoots,
  trash: (path: string) => Promise<string>
): {
  plan(pack: PackRef): Promise<PackDeletionPlan>
  remove(pack: PackRef): Promise<DeletedPack>
  putBack(id: string): Promise<string | null>
} {
  const trashed = new Map<string, Trashed>()
  return {
    async plan(pack) {
      const found = roots()
      const { items, size, repositories } = await planFor(found, pack)
      return { items, size, repositories, home: found.home }
    },
    async remove(pack) {
      const found = roots()
      const plan = await planFor(found, pack)
      if (plan.items.length === 0 && plan.keys.length === 0)
        throw new Error(t('skills.deleteNothing'))
      const done: Trashed = {
        moves: [],
        keys: [],
        projects: found.projects,
        skipped: new Set()
      }
      try {
        for (const { path } of plan.items) done.moves.push({ from: path, to: await trash(path) })
        for (const key of plan.keys) {
          const removed = await removeKey(key, [
            ...done.keys,
            ...[...trashed.values()].flatMap((other) => other.keys)
          ])
          if (removed) done.keys.push(removed)
        }
      } catch (error) {
        try {
          await restore(done)
        } catch (rollback) {
          throw new Error(
            t('skills.deleteStuck', { error: messageOf(error), rollback: messageOf(rollback) }),
            { cause: rollback }
          )
        }
        throw error
      }
      const id = randomUUID()
      trashed.set(id, done)
      return { id, size: plan.size }
    },
    async putBack(id) {
      const done = trashed.get(id)
      if (!done) throw new Error(t('skills.putBackGone'))
      await restore(done)
      trashed.delete(id)
      const skipped = [...done.skipped]
      return skipped.length > 0
        ? t('skills.putBackSkipped', { projects: skipped.join(', ') })
        : null
    }
  }
}
