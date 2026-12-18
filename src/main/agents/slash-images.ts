import type { ContentBlock } from '@agentclientprotocol/sdk'
import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { PROMPT_IMAGE_TYPES } from '../../shared/types'
import { SESSION_ID } from '../../shared/sessions'
import { atPath, unlessCode } from '../errno'
import { asRecord } from './air'

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .flatMap((block: unknown) => {
      const value = asRecord(block)
      return value?.type === 'text' && typeof value.text === 'string' ? [value.text] : []
    })
    .join('\n')
}

function imagesOf(content: unknown): ContentBlock[] {
  if (!Array.isArray(content)) return []
  return content.flatMap((block: unknown) => {
    const value = asRecord(block)
    const source = asRecord(value?.source)
    if (value?.type !== 'image' || source?.type !== 'base64' || typeof source.data !== 'string')
      return []
    const mimeType = PROMPT_IMAGE_TYPES.find((type) => type === source.media_type)
    return mimeType ? [{ type: 'image', mimeType, data: source.data }] : []
  })
}

// Claude appends a record after its parent, so a meta record's command is already known.
export async function slashCommandImages(
  lines: AsyncIterable<string> | Iterable<string>
): Promise<Map<string, ContentBlock[]>> {
  const commands = new Set<string>()
  const result = new Map<string, ContentBlock[]>()
  for await (const line of lines) {
    if (!line.includes('command-name') && !line.includes('"isMeta":true')) continue
    let record: Record<string, unknown> | undefined
    try {
      record = asRecord(JSON.parse(line))
    } catch {
      continue
    }
    if (record?.type !== 'user') continue
    const content = asRecord(record.message)?.content
    if (typeof record.uuid === 'string' && textOf(content).includes('<command-name>'))
      commands.add(record.uuid)
    const parent = record.parentUuid
    if (record.isMeta !== true || typeof parent !== 'string' || !commands.has(parent)) continue
    const images = imagesOf(content)
    if (images.length) result.set(parent, [...(result.get(parent) ?? []), ...images])
  }
  return result
}

export async function readSlashCommandImages(
  historyBase: string,
  id: string
): Promise<Map<string, ContentBlock[]>> {
  if (!SESSION_ID.test(id)) return new Map()
  const projects = join(historyBase, 'projects')
  const folders = await atPath(
    projects,
    unlessCode('ENOENT', [], readdir(projects, { withFileTypes: true }))
  )
  for (const folder of folders) {
    if (!folder.isDirectory()) continue
    const file = join(projects, folder.name, `${id}.jsonl`)
    const log = await atPath(file, unlessCode('ENOENT', null, open(file)))
    if (!log) continue
    try {
      return await atPath(file, slashCommandImages(log.readLines()))
    } finally {
      await log.close()
    }
  }
  return new Map()
}
