import { dirname, isAbsolute, posix, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  TraceMap,
  originalPositionFor,
  sourceContentFor,
  type SourceMapInput
} from '@jridgewell/trace-mapping'
import { t } from '../../renderer/src/strings/t'
import { isRecord } from '../../shared/record'
import type { SourceView } from '../../shared/frontend-mode'
import type { FrameworkHints } from './picker/page-events'
import { callSiteFrame } from './picker/page/describe'
import { splitLines, withoutLineEnd } from '../../shared/lines'

export interface StackFrame {
  url: string
  line: number
  column: number
}

export interface MappedSource {
  // The source resolved against the map URL and sourceRoot.
  url: string
  line: number
  // The map's sourcesContent for this source.
  content: string | null
}

export type Identity =
  { file: string; verified: boolean } | { outside: string } | { ambiguous: string[] } | null

export type SourceLocation = SourceView

export interface LocatorIo {
  fetchText(url: string): Promise<string>
  files(): Promise<readonly string[]>
  // null: the file cannot be read safely, so it is not a match; a throw stops the lookup.
  read(file: string): Promise<string | null>
}

export type LocateResult = { location: SourceLocation } | { none: string }

const FRAME = /^\s*at (?:.*? \()?(.+?):(\d+):(\d+)\)?$/
const SNIPPET_RADIUS = 15
const SNIPPET_LINE_CHARS = 160

export function parseStackFrames(stack: string): StackFrame[] {
  const frames: StackFrame[] = []
  for (const text of splitLines(stack)) {
    const match = FRAME.exec(text)
    if (match) frames.push({ url: match[1], line: Number(match[2]), column: Number(match[3]) })
  }
  return frames
}

export function pickCallSite(frames: StackFrame[]): StackFrame | null {
  return (
    frames.find(({ url }) => {
      if (!/^https?:\/\//.test(url)) return false
      return !url.includes('/node_modules/') && !url.includes('/.vite/deps/')
    }) ?? null
  )
}

export function sourceMapUrlOf(moduleText: string, moduleUrl: string): string | null {
  const comments = [...moduleText.matchAll(/\/\/[#@] sourceMappingURL=([^\s'"]+)/g)]
  const ref = comments.at(-1)?.[1]
  if (!ref) return null
  if (ref.startsWith('data:')) return ref
  return URL.parse(ref, moduleUrl)?.href ?? null
}

function isSourceMap(map: unknown): map is SourceMapInput {
  return (
    isRecord(map) &&
    map.version === 3 &&
    Array.isArray(map.sources) &&
    typeof map.mappings === 'string'
  )
}

export function mapPosition(
  map: unknown,
  mapUrl: string,
  line: number,
  column: number
): MappedSource | null {
  if (!isSourceMap(map)) return null
  const traced = new TraceMap(map, mapUrl)
  const position = originalPositionFor(traced, { line, column: column - 1 })
  if (position.source === null) return null
  return {
    url: position.source,
    line: position.line,
    content: sourceContentFor(traced, position.source)
  }
}

type SourcePath = { absolute: string } | { relative: string } | null

function inside(worktree: string, absolute: string): string | null {
  const path = relative(worktree, absolute)
  if (!path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) return null
  return path.split(sep).join('/')
}

function sourcePath(url: string, worktree: string): SourcePath {
  const bare = url.replace(/[?#].*$/s, '')
  const webpack = /^webpack:\/\/[^/]*\/(.*)$/.exec(bare)
  if (webpack) return relativePath(webpack[1])
  if (/^https?:\/\//.test(bare)) {
    let path: string
    try {
      path = decodeURIComponent(new URL(bare).pathname)
    } catch {
      return null
    }
    if (path.startsWith('/@fs/')) return { absolute: path.slice(4) }
    // A map that names absolute file paths reaches here resolved against the page URL.
    if (inside(worktree, path) !== null) return { absolute: path }
    return relativePath(path.slice(1))
  }
  if (bare.startsWith('file://')) return { absolute: fileURLToPath(bare) }
  if (bare.startsWith('/@fs/')) return { absolute: bare.slice(4) }
  if (bare.startsWith('/')) return { absolute: bare }
  return relativePath(bare)
}

function relativePath(path: string): SourcePath {
  const normal = posix.normalize(path).replace(/^(\.\/)+/, '')
  if (!normal || normal === '.' || normal.split('/').includes('..')) return null
  return { relative: normal }
}

export async function identifySource(
  source: MappedSource,
  files: () => Promise<readonly string[]>,
  read: (file: string) => Promise<string | null>,
  worktree: string
): Promise<Identity> {
  const path = sourcePath(source.url, worktree)
  if (path === null) return null
  if ('absolute' in path) {
    const file = inside(worktree, path.absolute)
    if (file === null) return { outside: path.absolute }
    const text = await read(file)
    return text === null ? null : { file, verified: text === source.content }
  }
  const candidates = (await files()).filter(
    (file) => file === path.relative || file.endsWith(`/${path.relative}`)
  )
  if (source.content === null)
    return candidates.length === 1 ? { file: candidates[0], verified: false } : null
  const matching: string[] = []
  for (const file of candidates) if ((await read(file)) === source.content) matching.push(file)
  if (matching.length > 1) return { ambiguous: matching }
  return matching.length === 1 ? { file: matching[0], verified: true } : null
}

export function snippetOf(
  text: string,
  line: number
): { startLine: number; endLine: number; text: string } {
  const lines = splitLines(withoutLineEnd(text))
  const startLine = Math.max(1, line - SNIPPET_RADIUS)
  const endLine = Math.min(lines.length, line + SNIPPET_RADIUS)
  return {
    startLine,
    endLine,
    text: lines
      .slice(startLine - 1, endLine)
      .map((content, index) => `${startLine + index}| ${content.slice(0, SNIPPET_LINE_CHARS)}`)
      .join('\n')
  }
}

function decodeDataUrl(url: string): string | null {
  const comma = url.indexOf(',')
  if (comma < 0) return null
  const body = url.slice(comma + 1)
  if (url.slice(0, comma).split(';').includes('base64'))
    return Buffer.from(body, 'base64').toString('utf8')
  try {
    return decodeURIComponent(body)
  } catch {
    return null
  }
}

function parseJson(text: string | null): unknown {
  if (text === null) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

interface Locator {
  worktree: string
  io: LocatorIo
}

// null: this framework has no answer, so the chain moves on.
async function fromSource(
  { worktree, io }: Locator,
  source: MappedSource,
  via: SourceLocation['via']
): Promise<LocateResult | null> {
  const identity = await identifySource(source, io.files, io.read, worktree)
  if (identity === null) return null
  if ('outside' in identity)
    return { none: t('frontend.servedElsewhere', { dir: dirname(identity.outside) }) }
  if ('ambiguous' in identity) {
    const path = sourcePath(source.url, worktree)
    const name = path && 'relative' in path ? path.relative : identity.ambiguous[0]
    return { none: t('frontend.ambiguousSource', { path: name }) }
  }
  return { location: { file: identity.file, line: source.line, via, verified: identity.verified } }
}

async function fromReact(locator: Locator, stack: string): Promise<LocateResult | null> {
  // The page counts producers by this same frame, so both agree on which call made the element.
  const site = callSiteFrame(stack)
  const frame = site ? pickCallSite(parseStackFrames(site)) : null
  if (!frame) return null
  const moduleText = await locator.io.fetchText(frame.url)
  const ref = sourceMapUrlOf(moduleText, frame.url)
  if (!ref) return { none: t('frontend.noSourceMap', { url: frame.url }) }
  const inline = ref.startsWith('data:')
  // An inline map's relative sources resolve against its module.
  const mapUrl = inline ? frame.url : ref
  const map = parseJson(inline ? decodeDataUrl(ref) : await locator.io.fetchText(ref))
  if (!isSourceMap(map)) return { none: t('frontend.unreadableSourceMap', { url: mapUrl }) }
  const source = mapPosition(map, mapUrl, frame.line, frame.column)
  return source && fromSource(locator, source, 'react')
}

function servedElsewhere(worktree: string, servedFrom: readonly string[]): string | null {
  for (const id of servedFrom) {
    const path = id.replace(/[?#].*$/s, '')
    // Package styles live wherever node_modules does, which says nothing about the app's folder.
    if (!isAbsolute(path) || path.includes('/node_modules/')) continue
    if (inside(worktree, path) === null) return dirname(path)
  }
  return null
}

export async function locateSource(
  hints: FrameworkHints,
  ctx: { worktree: string; servedFrom: readonly string[] },
  io: LocatorIo
): Promise<LocateResult> {
  const elsewhere = servedElsewhere(ctx.worktree, ctx.servedFrom)
  if (elsewhere !== null) return { none: t('frontend.servedElsewhere', { dir: elsewhere }) }
  const locator = { worktree: ctx.worktree, io }
  const { react, svelte, vue } = hints
  const found =
    (react?.debugStack ? await fromReact(locator, react.debugStack) : null) ??
    (svelte
      ? await fromSource(locator, { url: svelte.file, line: svelte.line, content: null }, 'svelte')
      : null) ??
    (vue
      ? await fromSource(locator, { url: vue.file, line: vue.line ?? 1, content: null }, 'vue')
      : null)
  return found ?? { none: t('frontend.noSource') }
}
