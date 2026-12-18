import { isAbsolute, join, relative, resolve, dirname, sep } from 'node:path'
import {
  TOKEN_CATEGORIES,
  type ProjectTheme,
  type ThemeToken,
  type TokenCategory
} from '../../../shared/theme'
import { isRecord } from '../../../shared/record'
import { below, within } from '../../path-check'
import { readBoundedInWorktree, readPackageFile, stateInWorktree } from '../../worktree-fs'
import { themeEvents, tokensFromV4, type ThemeDecl, type ThemeEvent } from './tailwind-v4'
import { literalTheme } from './tailwind-v3'
import { tokensFromVariables } from './css-variables'

// Caps on one theme read, counted per expansion: an import graph that branches can repeat a sheet
// many times within the depth and per-file limits.
export const MAX_THEME_IMPORTS = 256
export const MAX_THEME_BYTES = 8 * 1024 * 1024
export const MAX_THEME_DECLARATIONS = 10_000

interface ParsedSheet {
  events: ThemeEvent[]
  bytes: number
}

export interface ThemeIo {
  read(path: string): Promise<string | null>
}
function isInside(root: string, path: string): boolean {
  return within(path, root)
}
function parseRecord(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}
// Supported exports: a string for "."; an object of subpaths, or of conditions for ".", whose entry
// is a string or holds a string "style". Unsupported, so unresolved: arrays, nested conditions,
// subpath patterns, and subpaths the exports do not list.
export function packageStyle(manifest: string, subpath: string): string | null {
  const pkg = parseRecord(manifest)
  if (!pkg) return null
  if (!('exports' in pkg))
    return subpath || (typeof pkg.style === 'string' ? pkg.style : 'index.css')
  const key = subpath ? `./${subpath}` : '.'
  const exported = pkg.exports
  if (typeof exported === 'string') return key === '.' ? exported : null
  if (!isRecord(exported)) return null
  const bySubpath = Object.keys(exported).some((name) => name.startsWith('.'))
  const entry = bySubpath
    ? Object.hasOwn(exported, key)
      ? exported[key]
      : undefined
    : key === '.'
      ? exported
      : undefined
  if (typeof entry === 'string') return entry
  return isRecord(entry) && typeof entry.style === 'string' ? entry.style : null
}
// A logical path split at its last node_modules: the folder holding it, the package and the file.
function packageParts(
  root: string,
  path: string
): { dir: string; pkg: string; rel: string } | null {
  const parts = relative(root, path).split(sep)
  const at = parts.lastIndexOf('node_modules')
  if (at < 0) return null
  const end = at + (parts[at + 1]?.startsWith('@') ? 3 : 2)
  return {
    dir: parts.slice(0, at).join(sep),
    pkg: parts.slice(at + 1, end).join('/'),
    rel: parts.slice(end).join('/')
  }
}
export async function readProjectTheme(
  input: {
    worktree: string
    entries: string[]
    tailwind: 3 | 4 | null
    configPath: string | null
    variables: { name: string; value: string }[]
  },
  io: ThemeIo
): Promise<ProjectTheme> {
  const root = resolve(input.worktree)
  const read = async (path: string): Promise<string | null> =>
    isInside(root, path) ? io.read(path) : null
  const result: ProjectTheme = {
    tailwind: input.tailwind,
    tokens: [],
    unavailable: [],
    unresolved: []
  }
  const markUnresolved = (target: string): void => {
    if (!result.unresolved.includes(target)) result.unresolved.push(target)
    result.unavailable = [...TOKEN_CATEGORIES]
  }
  if (input.tailwind === null) {
    result.tokens = tokensFromVariables(input.variables)
    return result
  }
  if (input.tailwind === 3) {
    const source = input.configPath ? await read(resolve(root, input.configPath)) : null
    if (source === null) markUnresolved(input.configPath ?? 'tailwind.config')
    else Object.assign(result, literalTheme(source))
    return result
  }
  const resolveImport = async (target: string, from: string): Promise<string | null> => {
    if (target.startsWith('.') || isAbsolute(target)) {
      const path = resolve(dirname(from), target)
      const owner = packageParts(root, from)
      return owner === null || below(path, resolve(root, owner.dir, 'node_modules', owner.pkg))
        ? path
        : null
    }
    const parts = target.split('/')
    const packageName = parts.splice(0, target.startsWith('@') ? 2 : 1).join('/')
    for (let directory = dirname(from); isInside(root, directory); directory = dirname(directory)) {
      const packageDirectory = resolve(directory, 'node_modules', packageName)
      const manifest = await read(resolve(packageDirectory, 'package.json'))
      if (manifest !== null) {
        const style = packageStyle(manifest, parts.join('/'))
        const path = style === null ? null : resolve(packageDirectory, style)
        return path !== null && below(path, packageDirectory) ? path : null
      }
      if (directory === root) break
    }
    return null
  }
  const sheets = new Map<string, Promise<ParsedSheet | null>>()
  const sheet = (path: string): Promise<ParsedSheet | null> => {
    let parsed = sheets.get(path)
    if (!parsed) {
      parsed = read(path).then((css) =>
        css === null ? null : { events: themeEvents(css), bytes: Buffer.byteLength(css) }
      )
      sheets.set(path, parsed)
    }
    return parsed
  }
  const spent = { imports: 0, bytes: 0, declarations: 0 }
  let exhausted = false
  const spend = (kind: keyof typeof spent, amount: number, target: string): boolean => {
    spent[kind] += amount
    exhausted ||=
      spent.imports > MAX_THEME_IMPORTS ||
      spent.bytes > MAX_THEME_BYTES ||
      spent.declarations > MAX_THEME_DECLARATIONS
    if (exhausted) markUnresolved(target)
    return !exhausted
  }
  const declarations: ThemeDecl[] = []
  const active = new Set<string>()
  const visit = async (path: string, target: string, depth: number): Promise<void> => {
    if (exhausted) return
    if (depth > 8 || active.has(path)) {
      markUnresolved(target)
      return
    }
    if (depth > 0 && !spend('imports', 1, target)) return
    const parsed = await sheet(path)
    if (parsed === null) {
      markUnresolved(target)
      return
    }
    if (!spend('bytes', parsed.bytes, target)) return
    active.add(path)
    for (const event of parsed.events) {
      if (exhausted) break
      if ('declaration' in event) {
        if (spend('declarations', 1, target)) declarations.push(event.declaration)
      } else if (!/^(?:https?:)?\/\//i.test(event.import)) {
        const imported = await resolveImport(event.import, path)
        if (imported) await visit(imported, event.import, depth + 1)
        else markUnresolved(event.import)
      }
    }
    active.delete(path)
  }
  for (const entry of input.entries) {
    if (!isAbsolute(entry)) markUnresolved(entry)
    else await visit(resolve(entry), entry, 0)
  }
  if (!result.unresolved.length) result.tokens = tokensFromV4(declarations)
  return result
}

export async function tailwindVersion(
  worktree: string,
  appDir: string,
  io: ThemeIo
): Promise<3 | 4 | null> {
  const root = resolve(worktree)
  for (let directory = resolve(root, appDir); isInside(root, directory);) {
    const manifest = await io.read(resolve(directory, 'node_modules/tailwindcss/package.json'))
    if (manifest !== null) {
      const version = parseRecord(manifest)?.version
      const major = typeof version === 'string' ? version.split('.')[0] : ''
      return major === '3' ? 3 : major === '4' ? 4 : null
    }
    if (directory === root) break
    directory = dirname(directory)
  }
  return null
}

const THEME_FILE_BYTES = 1024 * 1024

// Paths stay logical here; a path under node_modules is read from its package, anything else from
// the worktree. A refused read is null, so its import is reported as unresolved.
export function worktreeThemeIo(worktree: string): ThemeIo {
  const directories = new Map<string, Promise<string>>()
  const readBytes = (path: string): Promise<Buffer | 'tooLarge' | null> => {
    const owner = packageParts(worktree, path)
    if (!owner) return readBoundedInWorktree(worktree, relative(worktree, path), THEME_FILE_BYTES)
    return readPackageFile(worktree, owner.dir, owner.pkg, owner.rel, {
      maxBytes: THEME_FILE_BYTES,
      directories
    })
  }
  return {
    read: async (path) => {
      try {
        const bytes = await readBytes(path)
        return Buffer.isBuffer(bytes) ? bytes.toString('utf8') : null
      } catch {
        return null
      }
    }
  }
}

const CONFIG_NAMES = ['ts', 'js', 'cjs', 'mjs'].map((extension) => `tailwind.config.${extension}`)

// A path that is not safe to read counts as absent.
async function isFile(worktree: string, file: string): Promise<boolean> {
  return (await stateInWorktree(worktree, file).catch(() => null))?.type === 'file'
}

// The nearest folder above the source with a package.json; '' is the worktree itself.
async function appFolder(worktree: string, file: string): Promise<string> {
  for (let dir = dirname(file); dir !== '.'; dir = dirname(dir))
    if (await isFile(worktree, join(dir, 'package.json'))) return dir
  return ''
}

async function tailwindConfig(worktree: string, app: string): Promise<string | null> {
  for (const name of CONFIG_NAMES)
    if (await isFile(worktree, join(app, name))) return join(app, name)
  return null
}

// The theme of the app a source file belongs to, with the CSS entries and root variables the page
// reports. `worktree` is a real path.
export async function readSourceTheme(
  worktree: string,
  file: string,
  page: {
    cssEntries: () => Promise<{ devIds: string[]; links: string[] }>
    rootVariables: () => Promise<{ name: string; value: string }[]>
  }
): Promise<ProjectTheme> {
  const app = await appFolder(worktree, file)
  const io = worktreeThemeIo(worktree)
  const tailwind = await tailwindVersion(worktree, app, io)
  const { devIds, links } = await page.cssEntries()
  return readProjectTheme(
    {
      worktree,
      entries: [...devIds, ...links.map((link) => join(worktree, app, link))],
      tailwind,
      configPath: tailwind === 3 ? await tailwindConfig(worktree, app) : null,
      variables: tailwind === null ? await page.rootVariables() : []
    },
    io
  )
}

export function tokensByCategory(theme: ProjectTheme): Record<TokenCategory, ThemeToken[]> {
  return Object.fromEntries(
    TOKEN_CATEGORIES.map((category) => [
      category,
      theme.unavailable.includes(category)
        ? []
        : theme.tokens.filter((token) => token.category === category)
    ])
  ) as Record<TokenCategory, ThemeToken[]>
}
