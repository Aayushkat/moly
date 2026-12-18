import { randomUUID } from 'node:crypto'
import {
  access,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat
} from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import type { AiAccount, Space } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { CLAUDE_HISTORY_DIRS, CODEX_HISTORY_DIRS } from '../accounts/history-share'
import { exists, hasCode, isPermissionDenied, unlessCode } from '../errno'
import { isRecord } from '../../shared/record'
import { within } from '../path-check'
import {
  kindOf,
  linkedTarget,
  linkShared,
  linkState,
  preserveEntry,
  unlinkShared
} from '../shared-link'
import { cpTree, placeLink, realpathOrSelf, writeIfMissing } from './fs-safe'

export const CLAUDE_SET_ENTRIES = [
  'skills',
  'agents',
  'commands',
  'rules',
  'plugins',
  'hooks',
  'output-styles',
  'settings.json',
  'CLAUDE.md'
] as const
export const CODEX_SET_ENTRIES = ['skills', 'prompts', 'AGENTS.md', 'hooks.json'] as const
export const DROPPED_SETTINGS_KEYS = [
  'env',
  'apiKeyHelper',
  'awsAuthRefresh',
  'awsCredentialExport'
] as const

const MARKER = '.molylab-set.json'
const EMPTY_PLUGIN_REGISTRY = '{\n  "version": 2,\n  "plugins": {}\n}\n'
const PLUGIN_REGISTRY_FILES = ['installed_plugins.json', 'known_marketplaces.json']
// Login, app state and history stay with the account, whatever links point where.
const ACCOUNT_OWNED = new Set<string>([
  '.claude.json',
  '.credentials.json',
  'config.toml',
  'auth.json',
  ...CLAUDE_HISTORY_DIRS,
  ...CODEX_HISTORY_DIRS
])

export interface VendorRoots {
  claude: string
  codex: string
}

export function setRootsFor(space: Space): VendorRoots | null {
  if (space.configMode !== 'own' || space.ownConfigDir === null) return null
  return { claude: join(space.ownConfigDir, 'claude'), codex: join(space.ownConfigDir, 'codex') }
}

async function copyIfMissing(from: string, to: string): Promise<void> {
  const info = await unlessCode('ENOENT', null, stat(from))
  if (!info?.isFile()) return
  await writeIfMissing(dirname(to), basename(to), await readFile(from), info.mode)
}

// The marker goes first, so a folder left by a run cut short is reopened instead of refused for
// having no marker.
export async function createOwnConfigSet(input: {
  root: string
  from: 'base' | 'empty'
  claudeBase: string
  codexBase: string
  agentsBase: string
}): Promise<{ notes: string[] }> {
  const { root, claudeBase, codexBase, agentsBase } = input
  const entries: string[] = await unlessCode('ENOENT', [], readdir(root))
  if (entries.length > 0 && !entries.includes(MARKER)) {
    throw new Error(t('ownSet.folderExists', { path: root }))
  }
  await mkdir(root, { recursive: true, mode: 0o700 })
  await writeIfMissing(root, MARKER, '{}\n', 0o644)
  const claude = join(root, 'claude')
  const codex = join(root, 'codex')
  await mkdir(join(claude, 'skills'), { recursive: true })
  const plugins = join(claude, 'plugins')
  await mkdir(plugins, { recursive: true })
  await mkdir(join(codex, 'skills'), { recursive: true })
  const cache = join(plugins, 'cache')
  if (!(await exists(cache)))
    await linkShared(join(claudeBase, 'plugins', 'cache'), cache, 'folder')

  if (input.from === 'empty') {
    await writeIfMissing(claude, 'settings.json', '{}\n', 0o644)
    await writeIfMissing(claude, 'CLAUDE.md', '', 0o644)
    await writeIfMissing(plugins, 'installed_plugins.json', EMPTY_PLUGIN_REGISTRY, 0o644)
    await writeIfMissing(codex, 'AGENTS.md', '', 0o644)
    return { notes: [] }
  }

  const notes: string[] = []
  // Codex reads user skills from the agents folder, not its own older skills folder.
  for (const [vendor, skills] of [
    ['claude', join(claudeBase, 'skills')],
    ['codex', join(agentsBase, 'skills')]
  ] as const) {
    for (const skipped of await copySkills(skills, join(root, vendor, 'skills'))) {
      const path = [vendor, 'skills', skipped].filter(Boolean).join('/')
      notes.push(t('ownSet.skippedEntry', { path }))
    }
  }
  await copyIfMissing(join(claudeBase, 'CLAUDE.md'), join(claude, 'CLAUDE.md'))
  await copyIfMissing(join(codexBase, 'AGENTS.md'), join(codex, 'AGENTS.md'))
  for (const name of PLUGIN_REGISTRY_FILES) {
    await copyIfMissing(join(claudeBase, 'plugins', name), join(plugins, name))
  }
  const dropped = await copySettings(
    join(claudeBase, 'settings.json'),
    join(claude, 'settings.json')
  )
  if (dropped.length > 0) notes.push(t('ownSet.droppedSettings', { keys: dropped.join(', ') }))
  return { notes }
}

// A locked entry, or a file where a folder should be, is left out rather than failing the whole set.
const isUnusable = (error: unknown): boolean =>
  isPermissionDenied(error) || hasCode(error, 'ENOTDIR')

// Failures writing into the own set are real; only the source side is skipped. A copy error names
// both ends, so a readable source with a destination inside the set means the destination failed.
function isWriteSide(error: unknown, to: string, sourceReadable: boolean): boolean {
  const source = hasStringField(error, 'path')
  const dest = hasStringField(error, 'dest')
  if (source !== null && within(source, to)) return true
  if (dest === null || !within(dest, to)) return false
  return source === null || sourceReadable
}

const isReadable = (path: string | null): Promise<boolean> =>
  path === null
    ? Promise.resolve(false)
    : access(path, constants.R_OK).then(
        () => true,
        () => false
      )

const hasStringField = (error: unknown, key: 'path' | 'dest'): string | null =>
  isRecord(error) && typeof error[key] === 'string' ? error[key] : null

async function copySkills(from: string, to: string): Promise<string[]> {
  const skipped: string[] = []
  let names: string[]
  try {
    names = await unlessCode('ENOENT', [], readdir(from))
  } catch (error) {
    if (!isUnusable(error) && !hasCode(error, 'ELOOP')) throw error
    return ['']
  }
  await mkdir(to, { recursive: true })
  for (const name of names.sort()) {
    if (await exists(join(to, name))) continue
    const staging = join(to, `.${name}.${randomUUID()}.tmp`)
    try {
      const result = await cpTree(join(from, name), staging)
      // cpTree creates nothing if the source is gone or is not a file, directory or symlink (skipped: ['']), so there may be nothing to rename.
      if (await exists(staging)) await rename(staging, join(to, name))
      skipped.push(...result.skipped.map((rel) => (rel ? `${name}/${rel}` : name)))
    } catch (error) {
      if (!isUnusable(error)) throw error
      const sourceReadable = await isReadable(hasStringField(error, 'path'))
      if (isWriteSide(error, to, sourceReadable)) throw error
      skipped.push(name)
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  }
  return skipped
}

// Returns the names of the keys left out; their values are never read into a note or error.
async function copySettings(from: string, to: string): Promise<string[]> {
  const info = await unlessCode('ENOENT', null, stat(from))
  if (!info?.isFile() || (await exists(to))) return []
  let settings: unknown = null
  try {
    settings = JSON.parse(await readFile(from, 'utf8'))
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  if (!isRecord(settings)) throw new Error(t('ownSet.settingsInvalid', { path: from }))
  const dropped = DROPPED_SETTINGS_KEYS.filter((key) => Object.hasOwn(settings, key))
  for (const key of dropped) delete settings[key]
  const content = `${JSON.stringify(settings, null, 2)}\n`
  await writeIfMissing(dirname(to), basename(to), content, info.mode)
  return dropped
}

// A null target means the entry has no place in the account: a link goes, a real entry is preserved.
interface SetLinkChange {
  name: string
  target: string | null
}

async function setLinkChanges(
  account: AiAccount,
  roots: VendorRoots,
  bases: VendorRoots
): Promise<{ dir: string; changes: SetLinkChange[] }> {
  const dir = resolve(account.configDir)
  const realDir = await realpathOrSelf(dir)
  if (account.vendor === 'grok') return { dir, changes: [] }
  const baseRoots: Record<keyof VendorRoots, readonly [string, string]> = {
    claude: [resolve(bases.claude), await realpathOrSelf(bases.claude)],
    codex: [resolve(bases.codex), await realpathOrSelf(bases.codex)]
  }
  const insideBase = ([base, realBase]: readonly [string, string]): boolean =>
    within(dir, base) || within(realDir, realBase)
  if (Object.values(baseRoots).some(insideBase)) {
    throw new Error(t('ownSet.insideBase', { path: account.configDir }))
  }
  const root = resolve(roots[account.vendor])
  const entries: readonly string[] =
    account.vendor === 'claude' ? CLAUDE_SET_ENTRIES : CODEX_SET_ENTRIES
  const changes: SetLinkChange[] = []

  for (const name of entries) {
    const path = join(dir, name)
    const target = join(root, name)
    if (await exists(target)) {
      if ((await linkState(path, target, await kindOf(target))) !== 'linked') {
        changes.push({ name, target })
      }
    } else if (await unlessCode('ENOENT', null, lstat(path))) changes.push({ name, target: null })
  }

  const vendorBases = baseRoots[account.vendor]
  const intoBase = (target: string): boolean => vendorBases.some((base) => within(target, base))
  for (const name of await readdir(dir)) {
    if (entries.includes(name) || ACCOUNT_OWNED.has(name)) continue
    const path = join(dir, name)
    const literal = await linkedTarget(path)
    if (literal === null) continue
    const target = await unlessCode('ENOENT', literal, realpath(path))
    if (intoBase(literal) || intoBase(target)) changes.push({ name, target: null })
  }
  return { dir, changes }
}

export async function accountFollowsSet(
  account: AiAccount,
  roots: VendorRoots,
  bases: VendorRoots
): Promise<boolean> {
  return (await setLinkChanges(account, roots, bases)).changes.length === 0
}

export async function linkAccountToSet(
  account: AiAccount,
  roots: VendorRoots,
  bases: VendorRoots
): Promise<{ linked: string[]; removed: string[]; preserved: string[] }> {
  const { dir, changes } = await setLinkChanges(account, roots, bases)
  const linked: string[] = []
  const removed: string[] = []
  const preserved: string[] = []
  for (const { name, target } of changes) {
    const path = join(dir, name)
    if (target !== null) {
      const saved = await placeLink(path, target)
      linked.push(name)
      if (saved !== null) preserved.push(saved)
    } else if ((await linkedTarget(path)) !== null) {
      const saved = await unlinkShared(path)
      removed.push(name)
      if (saved !== null) preserved.push(saved)
    } else preserved.push(await preserveEntry(dir, name))
  }
  return { linked, removed, preserved }
}

// Links an Own-mode launch left in the account, which Shared mode drops before provisioning.
export async function linksIntoSet(account: AiAccount, ownConfigDir: string): Promise<string[]> {
  const dir = resolve(account.configDir)
  const names: string[] = []
  for (const name of await readdir(dir)) {
    const target = await linkedTarget(join(dir, name))
    if (target !== null && within(target, resolve(ownConfigDir))) names.push(name)
  }
  return names
}
