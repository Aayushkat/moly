import { createHash } from 'node:crypto'
import {
  mediaExtension,
  mediaKindOf,
  mediaType,
  type HiggsfieldMedia,
  type MediaKind
} from '../../shared/higgsfield'

export const MEDIA_SCHEME = 'moly-media'
const MEDIA_HOST = 'media'

export const MEDIA_LIMITS: Record<MediaKind, { bytes: number; timeoutMs: number }> = {
  image: { bytes: 10 * 1024 * 1024, timeoutMs: 10_000 },
  video: { bytes: 200 * 1024 * 1024, timeoutMs: 120_000 },
  audio: { bytes: 50 * 1024 * 1024, timeoutMs: 60_000 }
}

export const MEDIA_BUDGET_BYTES = 2 * 1024 * 1024 * 1024

const DEFAULT_EXTENSIONS: Record<MediaKind, string> = { image: 'png', video: 'mp4', audio: 'mp3' }

const SESSION_ID = /^[\w-]{1,128}$/
const FILE_NAME = /^[0-9a-f]{32}\.(\w+)$/

export function isMediaSessionId(id: string): boolean {
  return SESSION_ID.test(id)
}

// One file per result address, named so the address alone finds it again.
export function mediaFileName({ kind, url }: HiggsfieldMedia): string {
  const extension = mediaExtension(url) ?? ''
  const kept = mediaKindOf(extension) === kind ? extension : DEFAULT_EXTENSIONS[kind]
  return `${createHash('sha256').update(url).digest('hex').slice(0, 32)}.${kept}`
}

export function mediaContentType(file: string): string | null {
  const extension = FILE_NAME.exec(file)?.[1]
  return extension ? mediaType(extension) : null
}

export function mediaAddress(sessionId: string, file: string): string {
  return `${MEDIA_SCHEME}://${MEDIA_HOST}/${sessionId}/${file}`
}

export function parseMediaAddress(raw: string): { sessionId: string; file: string } | null {
  const url = URL.parse(raw)
  if (url?.protocol !== `${MEDIA_SCHEME}:` || url.host !== MEDIA_HOST || url.search) return null
  const [sessionId = '', file = '', ...rest] = url.pathname.slice(1).split('/')
  if (rest.length > 0 || !isMediaSessionId(sessionId) || !mediaContentType(file)) return null
  return { sessionId, file }
}

type ByteRange = { start: number; end: number } | 'unsatisfiable' | null

// A single "bytes=" range, which is all a media element asks for; anything else is served whole.
export function byteRange(header: string | null, size: number): ByteRange {
  const match = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null
  if (!match || (match[1] === '' && match[2] === '')) return null
  if (match[1] === '') {
    const suffix = Number(match[2])
    if (suffix === 0 || size === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(match[1])
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1)
  if (start >= size || end < start) return 'unsatisfiable'
  return { start, end }
}

export interface StoredMedia {
  path: string
  size: number
  modifiedMs: number
}

// Oldest files go first until the rest fit the budget; the file just kept always stays.
export function mediaToEvict(files: StoredMedia[], budget: number, keep: string): string[] {
  let total = files.reduce((sum, file) => sum + file.size, 0)
  const evicted: string[] = []
  for (const file of [...files].sort((a, b) => a.modifiedMs - b.modifiedMs)) {
    if (total <= budget) break
    if (file.path === keep) continue
    evicted.push(file.path)
    total -= file.size
  }
  return evicted
}
