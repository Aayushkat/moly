import {
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  rmdir,
  unlink,
  writeFile
} from 'node:fs/promises'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import type { SkippedLink } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { placeLink, realpathOrSelf } from '../config/fs-safe'
import { preserveEntry } from '../shared-link'
import { hasCode, isPermissionDenied, unlessCode } from '../errno'
import { isRecord } from '../../shared/record'
import { isWithin } from '../../shared/path-rules'
import { relativeInside, within } from '../path-check'
import { NEVER_SHARED, STRICT_SEED_COPIES } from './strict-lists'

const MANIFEST = '.molylab-strict-home.json'
const TOOL_INIT = '.molylab/tool-init.sh'
// .zprofile too: a zsh login shell runs path_helper after .zshenv, which moves the tool PATH last.
const STARTUP_FILES = ['.zshenv', '.zprofile', '.bash_profile', '.bashrc', '.profile']
const SOURCE_TOOL_INIT = `. "$HOME/${TOOL_INIT}"\n`
const SHELL_STARTUP = [
  '.zshrc',
  '.zshenv',
  '.zprofile',
  '.zlogin',
  '.bashrc',
  '.bash_profile',
  '.profile',
  '.oh-my-zsh'
]
const TOOL_HOMES: readonly (readonly [string, string])[] = [
  ['.nvm', 'NVM_DIR'],
  ['.pyenv', 'PYENV_ROOT'],
  ['.cargo', 'CARGO_HOME'],
  ['.rustup', 'RUSTUP_HOME'],
  ['.bun', 'BUN_INSTALL']
]

interface Manifest {
  links: string[]
  dirs: string[]
}

const isPlainRelative = (rel: string): boolean =>
  !isAbsolute(rel) && rel.split('/').every((part) => part !== '' && part !== '.' && part !== '..')

export function validateStrictLink(rel: string): string | null {
  if (!isPlainRelative(rel)) return t('strict.linkInvalid')
  const segments = rel.split('/')
  // macOS home folders are case-insensitive, so `.ZSHRC` is `.zshrc`.
  const [top = ''] = segments.map((part) => part.toLowerCase())
  if (top === 'molylab' || top.startsWith('.molylab')) return t('strict.linkMolylab')
  if (segments.length === 1 && top === 'library') return t('strict.linkLibrary')
  if (SHELL_STARTUP.includes(top)) return t('strict.linkStartupFile')
  return null
}

// Home-relative names are '/'-separated as typed in Settings, and strict home is refused on Windows, so they
// compare as macOS paths.
const relWithin = (rel: string, root: string): boolean => isWithin(`/${rel}`, `/${root}`, 'mac')

const isNeverShared = (rel: string): boolean =>
  NEVER_SHARED.some((secret) => relWithin(rel.toLowerCase(), secret))

const namesSecret = (rel: string): boolean =>
  NEVER_SHARED.some((secret) => relWithin(secret, rel.toLowerCase()))

const realpathOrNull = (path: string): Promise<string | null> =>
  unlessCode(['ENOENT', 'ELOOP'], null, realpath(path))

export async function ensureStrictHome(input: {
  home: string
  realHome: string
  links: string[]
  forbiddenRoots: string[]
  loginPath: string
  shimsDir: string
}): Promise<{ linked: string[]; skipped: SkippedLink[] }> {
  const { home, realHome } = input
  await mkdir(home, { recursive: true, mode: 0o700 })
  const forbidden = await Promise.all(input.forbiddenRoots.map(realpathOrSelf))
  const secrets = await Promise.all(NEVER_SHARED.map((rel) => realpathOrSelf(join(realHome, rel))))
  const insideSecret = (path: string): boolean => secrets.some((secret) => within(path, secret))
  const holdsSecret = (path: string): boolean => secrets.some((secret) => within(secret, path))
  const plan = new Map<string, string>()
  const linked: string[] = []
  const skipped: SkippedLink[] = []
  for (const rel of new Set(input.links)) {
    const reason = validateStrictLink(rel) ? 'invalid' : await checkEntry(rel)
    if (typeof reason === 'string') skipped.push({ rel, reason })
    else {
      await planEntry(rel, reason.source)
      linked.push(rel)
    }
  }
  // A link inside another planned link would be placed through it, into the real home.
  for (const rel of plan.keys()) {
    if (ancestorsOf([rel]).some((dir) => plan.has(dir))) plan.delete(rel)
  }
  const dirs = ancestorsOf([...plan.keys()])
  await removeStale(home, await readManifest(home), plan, dirs)
  for (const dir of dirs) await ensureRealDir(join(home, dir))
  for (const [rel, target] of plan) await placeLink(join(home, rel), target)
  await seedCopies(home, realHome)
  await writeManaged(home, TOOL_INIT, buildToolInit({ ...input, linked }))
  for (const file of STARTUP_FILES) await writeManaged(home, file, SOURCE_TOOL_INIT)
  const manifest: Manifest = { links: [...plan.keys()], dirs }
  await writeManaged(home, MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`)
  return { linked, skipped }

  async function checkEntry(
    rel: string
  ): Promise<Exclude<SkippedLink['reason'], 'invalid'> | { source: string }> {
    if (isNeverShared(rel)) return 'never-shared'
    const source = await realpathOrNull(join(realHome, rel))
    if (source === null) return 'missing'
    // A second name for a secret folder, such as a link to ~/.ssh.
    if (insideSecret(source)) return 'never-shared'
    if (forbidden.some((root) => within(source, root) || within(root, source))) return 'loop'
    return { source }
  }

  // A folder holding a never-shared entry, by name or through a link, becomes a real folder of
  // links to its other children.
  async function planEntry(rel: string, source: string): Promise<void> {
    if (!namesSecret(rel) && !holdsSecret(source) && !(await hasSecretLink(source))) {
      plan.set(rel, join(realHome, rel))
      return
    }
    for (const name of await readdir(source)) {
      const child = `${rel}/${name}`
      if (await leadsToSecret(join(source, name))) {
        skipped.push({ rel: child, reason: 'never-shared' })
        continue
      }
      const reason = await checkEntry(child)
      if (typeof reason === 'string') skipped.push({ rel: child, reason })
      else await planEntry(child, reason.source)
    }
  }

  // A link into a secret, or to a folder holding one. A dangling link is judged by where it
  // points, since the target may appear later.
  async function leadsToSecret(path: string): Promise<boolean> {
    if (!(await lstat(path)).isSymbolicLink()) return false
    const target = (await realpathOrNull(path)) ?? resolve(dirname(path), await readlink(path))
    return insideSecret(target) || holdsSecret(target)
  }

  async function hasSecretLink(source: string): Promise<boolean> {
    if (!(await lstat(source)).isDirectory()) return false
    try {
      return await containsSecretLink(source)
    } catch (error) {
      if (isPermissionDenied(error))
        throw new Error(t('strict.folderUnreadable', { path: source }), { cause: error })
      throw error
    }
  }

  // Never follows a directory link, so a link loop cannot walk back into this folder.
  async function containsSecretLink(dir: string): Promise<boolean> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isSymbolicLink()) {
        if (await leadsToSecret(path)) return true
      } else if (entry.isDirectory() && (await containsSecretLink(path))) return true
    }
    return false
  }
}

const depth = (rel: string): number => rel.split('/').length

function ancestorsOf(rels: string[]): string[] {
  const dirs = new Set<string>()
  for (const rel of rels) {
    const parts = rel.split('/')
    for (let end = 1; end < parts.length; end++) dirs.add(parts.slice(0, end).join('/'))
  }
  return [...dirs].sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))
}

// The home is the agent's to change, so the manifest is read as untrusted input.
async function readManifest(home: string): Promise<Manifest> {
  const text = await unlessCode('ENOENT', '', readFile(join(home, MANIFEST), 'utf8'))
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text)
  } catch {
    // An unreadable manifest is an empty one.
  }
  const rels = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((rel): rel is string => typeof rel === 'string' && isPlainRelative(rel))
      : []
  return isRecord(parsed)
    ? { links: rels(parsed['links']), dirs: rels(parsed['dirs']) }
    : { links: [], dirs: [] }
}

// False when a folder on the way is missing or was swapped for a link, which could lead out of
// the home.
async function realDirsUpTo(home: string, rel: string): Promise<boolean> {
  const parts = rel.split('/')
  for (let end = 1; end < parts.length; end++) {
    const entry = await unlessCode('ENOENT', null, lstat(join(home, ...parts.slice(0, end))))
    if (!entry?.isDirectory()) return false
  }
  return true
}

async function removeStale(
  home: string,
  previous: Manifest,
  plan: Map<string, string>,
  dirs: string[]
): Promise<void> {
  for (const rel of previous.links) {
    if (plan.has(rel) || !(await realDirsUpTo(home, rel))) continue
    const entry = await unlessCode('ENOENT', null, lstat(join(home, rel)))
    if (entry?.isSymbolicLink()) await unlink(join(home, rel))
  }
  const dropped = previous.dirs.filter((rel) => !dirs.includes(rel))
  for (const rel of dropped.sort((a, b) => depth(b) - depth(a))) {
    if (!(await realDirsUpTo(home, rel))) continue
    try {
      await rmdir(join(home, rel))
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'ENOTDIR'].some((code) => hasCode(error, code))) throw error
    }
  }
}

async function ensureRealDir(path: string): Promise<void> {
  const entry = await unlessCode('ENOENT', null, lstat(path))
  if (entry?.isDirectory()) return
  if (entry?.isSymbolicLink()) await unlink(path)
  else if (entry) await preserveEntry(dirname(path), basename(path))
  await mkdir(path, { mode: 0o700 })
}

async function ensureParents(home: string, rel: string): Promise<void> {
  for (const dir of ancestorsOf([rel])) await ensureRealDir(join(home, dir))
}

async function writeManaged(home: string, rel: string, content: string): Promise<void> {
  await ensureParents(home, rel)
  const path = join(home, rel)
  const entry = await unlessCode('ENOENT', null, lstat(path))
  if (entry?.isDirectory()) await preserveEntry(dirname(path), basename(path))
  else if (entry) await unlink(path)
  // wx never follows a link an agent might have put in its place.
  await writeFile(path, content, { flag: 'wx', mode: 0o644 })
}

async function seedCopies(home: string, realHome: string): Promise<void> {
  for (const rel of STRICT_SEED_COPIES) {
    if (await unlessCode('ENOENT', null, lstat(join(home, rel)))) continue
    const content = await unlessCode('ENOENT', null, readFile(join(realHome, rel)))
    if (content === null) continue
    await ensureParents(home, rel)
    await writeFile(join(home, rel), content, { flag: 'wx', mode: 0o644 })
  }
}

const doubleQuoted = (text: string): string => text.replace(/["$`\\]/g, '\\$&')

// The login PATH entries under the real home that a shared folder holds, relative to the home.
export function sharedToolPath(input: {
  realHome: string
  linked: string[]
  loginPath: string
}): string[] {
  const shared = (rel: string): boolean => input.linked.some((link) => relWithin(rel, link))
  return [
    ...new Set(
      input.loginPath
        .split(delimiter)
        .map((entry) => relativeInside(entry, input.realHome))
        .filter((rel): rel is string => rel !== null && rel !== '' && shared(rel))
    )
  ]
}

// Built only from the shared folder list and the login PATH: nothing from the user's env or rc files.
// The account guard shims stay first, or a shared folder's claude would run past them.
export function buildToolInit(input: {
  realHome: string
  linked: string[]
  loginPath: string
  shimsDir: string
}): string {
  const lines = TOOL_HOMES.filter(([rel]) => input.linked.includes(rel)).map(
    ([rel, name]) => `export ${name}="$HOME/${rel}"`
  )
  const prefix = [
    doubleQuoted(input.shimsDir),
    ...sharedToolPath(input).map((rel) => `$HOME/${doubleQuoted(rel)}`)
  ].join(delimiter)
  lines.push(`export PATH="${prefix}:$PATH"`)
  return lines.map((line) => `${line}\n`).join('')
}
