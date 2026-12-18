import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { ConfigItem, ConfigKind, ConfigScope, ConfigVendor } from '../../../shared/types'
import { t } from '../../../renderer/src/strings/t'
import { codeOf, hasCode } from '../../errno'
import { isRecord } from '../../../shared/record'

const MAX_FILE_BYTES = 4 * 1024 * 1024
export const MAX_CLAUDE_JSON_BYTES = 64 * 1024 * 1024
const PREVIEW_CHARS = 2000

export interface ItemContext {
  scope: ConfigScope
  vendor: ConfigVendor
}

export const preview = (text: string): string => text.slice(0, PREVIEW_CHARS)

export function makeItem(
  ctx: ItemContext,
  fields: Pick<ConfigItem, 'kind' | 'name' | 'path'> &
    Partial<Pick<ConfigItem, 'description' | 'pluginId' | 'enabled' | 'detail' | 'error'>>
): ConfigItem {
  const pluginId = fields.pluginId ?? null
  return {
    id: [
      Object.values(ctx.scope).join(':'),
      ctx.vendor,
      fields.kind,
      pluginId ?? '',
      fields.path,
      fields.name
    ].join('|'),
    vendor: ctx.vendor,
    scope: ctx.scope,
    description: '',
    enabled: null,
    detail: '',
    ...fields,
    pluginId
  }
}

export const errorItem = (
  ctx: ItemContext,
  kind: ConfigKind,
  path: string,
  error: string,
  pluginId: string | null = null,
  name: string = basename(path)
): ConfigItem => makeItem(ctx, { kind, name, path, error, pluginId })

export function uniqueIds(items: ConfigItem[]): ConfigItem[] {
  const seen = new Map<string, number>()
  return items.map((item) => {
    const count = (seen.get(item.id) ?? 0) + 1
    seen.set(item.id, count)
    return count === 1 ? item : { ...item, id: `${item.id}#${count}` }
  })
}

export type FileRead = { text: string } | { missing: true } | { error: string }
export type JsonRead = { value: Record<string, unknown> } | { missing: true } | { error: string }

// A named file is read as given; only directory scans refuse links.
export async function readTextFile(
  path: string,
  maxBytes: number = MAX_FILE_BYTES,
  shownPath: string = path
): Promise<FileRead> {
  try {
    const info = await stat(path)
    if (!info.isFile()) return { error: t('config.notFile', { path: shownPath }) }
    if (info.size > maxBytes)
      return {
        error: t('config.tooLarge', { path: shownPath, limit: `${maxBytes / 1024 / 1024} MiB` })
      }
    return { text: await readFile(path, 'utf8') }
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return { missing: true }
    return { error: t('config.unreadable', { path: shownPath, code: codeOf(error) }) }
  }
}

// A parse error quotes the file text, which may hold secrets, so it is dropped.
export function parseObject(
  text: string,
  path: string
): { value: Record<string, unknown> } | { error: string } {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { error: t('config.malformed', { path }) }
  }
  return isRecord(value) ? { value } : { error: t('config.notObject', { path }) }
}

export async function readJsonObject(
  path: string,
  maxBytes: number = MAX_FILE_BYTES
): Promise<JsonRead> {
  const read = await readTextFile(path, maxBytes)
  return 'text' in read ? parseObject(read.text, path) : read
}

export async function markdownItems(
  path: string,
  ctx: ItemContext,
  kind: 'claudemd' | 'agentsmd'
): Promise<ConfigItem[]> {
  const read = await readTextFile(path)
  if ('missing' in read) return []
  if ('error' in read) return [errorItem(ctx, kind, path, read.error)]
  return [makeItem(ctx, { kind, name: basename(path), path, detail: preview(read.text) })]
}
