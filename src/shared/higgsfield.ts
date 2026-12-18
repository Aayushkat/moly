import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { mcpItems, textItem } from './mcp-content'
import type { AppState, HiggsfieldAccount, McpServerConfig } from './types'

export const HIGGSFIELD_URL = 'https://mcp.higgsfield.ai/mcp'
export const higgsfieldTools = [
  'models_explore',
  'generate_image',
  'generate_video',
  'generate_audio',
  'jobs_wait',
  'show_generation_by_ids',
  'balance'
] as const
const generationTools = ['generate_image', 'generate_video', 'generate_audio']
const resultTools = ['jobs_wait', 'show_generation_by_ids']

export type HiggsfieldStatus = 'connected' | 'signedOut' | 'unreachable'

export function isHiggsfieldServer(server: McpServerConfig): boolean {
  if (server.transport !== 'http') return false
  const url = URL.parse(server.url)
  return url?.protocol === 'https:' && url.hostname === 'mcp.higgsfield.ai'
}

export function allowedHiggsfieldTool(name: string): boolean {
  return higgsfieldTools.some((tool) => tool === name)
}

export function spaceHiggsfieldAccount(state: AppState, spaceId: string): HiggsfieldAccount | null {
  const space = state.spaces.find(({ id }) => id === spaceId)
  return (
    state.higgsfieldAccounts.find(({ id }) => id === space?.identity.higgsfieldAccountId) ?? null
  )
}

const RESULT_HOSTS = ['cdn.higgsfield.ai', 'd8j0ntlcm91z4.cloudfront.net']

export function isHiggsfieldResultUrl(raw: string): boolean {
  const url = URL.parse(raw)
  return (
    url?.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    RESULT_HOSTS.includes(url.hostname)
  )
}

export function isHiggsfieldPlanRefusal(name: string, result: CallToolResult): boolean {
  return (
    generationTools.includes(name) &&
    result.isError === true &&
    result.content.some(
      (block) =>
        block.type === 'text' &&
        /\b(?:requires?|needs?)\s+(?:a\s+)?(?:basic|pro|ultimate|higher|paid|premium)\s+plan(?:\s+or\s+higher)?\b/i.test(
          block.text
        )
    )
  )
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export const MEDIA_KINDS = ['image', 'video', 'audio'] as const
export type MediaKind = (typeof MEDIA_KINDS)[number]
export interface HiggsfieldMedia {
  kind: MediaKind
  url: string
}
export type MediaFailure = 'refused' | 'tooLarge' | 'failed'
export type MediaLoad = { src: string } | { failure: MediaFailure }

const MEDIA_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac'
}

export function mediaType(extension: string): string | null {
  return Object.hasOwn(MEDIA_TYPES, extension) ? (MEDIA_TYPES[extension] ?? null) : null
}

export function mediaKindOf(extension: string): MediaKind | null {
  const type = mediaType(extension)
  return MEDIA_KINDS.find((kind) => type?.startsWith(`${kind}/`)) ?? null
}

export function mediaExtension(url: string): string | null {
  const extension = /\.(\w+)$/.exec(URL.parse(url)?.pathname ?? '')?.[1]?.toLowerCase()
  return extension ?? null
}

// A result's declared type wins over its file name, but a file of another kind, such as a
// video's still preview, is not that result.
function resultMedia(type: unknown, url: unknown): HiggsfieldMedia | null {
  if (typeof url !== 'string' || !isHiggsfieldResultUrl(url)) return null
  const declared = MEDIA_KINDS.find((kind) => kind === type) ?? null
  const named = mediaKindOf(mediaExtension(url) ?? '')
  if (declared && named && declared !== named) return null
  const kind = declared ?? named
  return kind ? { kind, url } : null
}

export function isHiggsfieldMedia(value: unknown): value is HiggsfieldMedia {
  const item = record(value)
  return (
    item !== null &&
    MEDIA_KINDS.some((kind) => kind === item.kind) &&
    typeof item.url === 'string' &&
    isHiggsfieldResultUrl(item.url)
  )
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

// Finished results in the JSON values of a jobs_wait or show_generation_by_ids result.
export function finishedHiggsfieldMedia(values: unknown[]): HiggsfieldMedia[] {
  const found = new Map<string, HiggsfieldMedia>()
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item)
      return
    }
    const item = record(value)
    if (!item) return
    if (['completed', 'succeeded'].includes(String(item.status))) {
      const type = item.type ?? item.media_type
      const raw = record(record(item.results)?.raw)
      const media = resultMedia(type, item.result_url) ?? resultMedia(type, raw?.url)
      if (media && !found.has(media.url)) found.set(media.url, media)
    }
    for (const key of ['jobs', 'generations', 'results']) visit(item[key])
  }
  for (const value of values) visit(value)
  return [...found.values()]
}

const RESULT_TOOL = /^(?:mcp__molylab__|mcp\.molylab\.)?(?:jobs_wait|show_generation_by_ids)$/

// Finished results in what an agent reports for a forwarded result call: claude-agent-acp sends
// the content the model saw, codex-acp the whole MCP result under `result`, structuredContent too.
export function higgsfieldToolMedia(toolName: string, rawOutput: unknown): HiggsfieldMedia[] {
  if (!RESULT_TOOL.test(toolName)) return []
  const outer = record(rawOutput)
  const result = record(outer?.result) ?? outer
  if (result?.isError === true || (outer?.error !== undefined && outer.error !== null)) return []
  const texts =
    typeof rawOutput === 'string' ? [rawOutput] : (mcpItems(rawOutput) ?? []).map(textItem)
  return finishedHiggsfieldMedia([result?.structuredContent, ...texts.map(parsed)])
}

export function finishedHiggsfieldResults(name: string, result: CallToolResult): HiggsfieldMedia[] {
  if (!resultTools.includes(name) || result.isError) return []
  const texts = result.content.flatMap((block) => (block.type === 'text' ? [block.text] : []))
  return finishedHiggsfieldMedia([result.structuredContent, ...texts.map(parsed)])
}

export function finishedHiggsfieldImages(name: string, result: CallToolResult): string[] {
  return finishedHiggsfieldResults(name, result)
    .flatMap(({ kind, url }) => (kind === 'image' ? [url] : []))
    .slice(0, 4)
}
