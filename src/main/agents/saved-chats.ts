import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isHiggsfieldMedia } from '../../shared/higgsfield'
import { isRecord } from '../../shared/record'
import type { ChatItem } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { renameHeld } from '../busy-file'
import { hasCode } from '../errno'

export class SavedChats {
  private readonly writes = new Map<string, Promise<void>>()

  constructor(private readonly directory: string) {}

  async load(id: string): Promise<ChatItem[]> {
    await this.writes.get(id)
    let text: string
    try {
      text = await readFile(this.file(id), 'utf8')
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return []
      throw new Error(t('errors.transcriptReadFailed'), { cause: error })
    }
    try {
      const saved: unknown = JSON.parse(text)
      if (!Array.isArray(saved) || !saved.every(validItem)) throw new Error('Invalid chat')
      return saved
    } catch {
      console.error(t('errors.transcriptReadFailed'))
      await this.remove(id)
      return []
    }
  }

  save(id: string, items: readonly ChatItem[]): Promise<void> {
    const text = JSON.stringify(items)
    return this.enqueue(id, async () => {
      try {
        await mkdir(this.directory, { recursive: true, mode: 0o700 })
        const file = this.file(id)
        await writeFile(`${file}.tmp`, text, { mode: 0o600 })
        await renameHeld(`${file}.tmp`, file)
      } catch (error) {
        throw new Error(t('errors.transcriptSaveFailed'), { cause: error })
      }
    })
  }

  async flush(): Promise<void> {
    const results = await Promise.allSettled(this.writes.values())
    const failure = results.find((result) => result.status === 'rejected')
    if (failure) throw failure.reason
  }

  remove(id: string): Promise<void> {
    return this.enqueue(id, async () => {
      try {
        await rm(this.file(id), { force: true })
        await rm(`${this.file(id)}.tmp`, { force: true })
      } catch (error) {
        throw new Error(t('errors.transcriptRemoveFailed'), { cause: error })
      }
    })
  }

  private enqueue(id: string, write: () => Promise<void>): Promise<void> {
    const pending = (this.writes.get(id) ?? Promise.resolve()).catch(() => undefined).then(write)
    this.writes.set(id, pending)
    return pending
  }

  private file(id: string): string {
    return join(this.directory, `${createHash('sha256').update(id).digest('hex')}.json`)
  }
}

const strings = (value: Record<string, unknown>, ...keys: string[]): boolean =>
  keys.every((key) => typeof value[key] === 'string')

function validBlock(value: unknown): boolean {
  if (!isRecord(value)) return false
  switch (value.type) {
    case 'text':
      return strings(value, 'text')
    case 'image':
    case 'audio':
      return strings(value, 'data', 'mimeType')
    case 'resource_link':
      return strings(value, 'name', 'uri')
    case 'resource':
      return (
        isRecord(value.resource) &&
        strings(value.resource, 'uri') &&
        (strings(value.resource, 'text') || strings(value.resource, 'blob'))
      )
    default:
      return false
  }
}

function validToolContent(value: unknown): boolean {
  if (!isRecord(value)) return false
  switch (value.type) {
    case 'content':
      return validBlock(value.content)
    case 'diff':
      return strings(value, 'path', 'newText')
    case 'terminal':
      return strings(value, 'terminalId')
    default:
      return false
  }
}

function validItem(value: unknown): value is ChatItem {
  if (!isRecord(value) || typeof value.id !== 'string') return false
  if (value.kind === 'notice')
    return (
      (value.turnId === null || typeof value.turnId === 'string') &&
      typeof value.text === 'string' &&
      (value.signInAccountId === undefined || typeof value.signInAccountId === 'string')
    )
  if (typeof value.turnId !== 'string') return false
  if (value.kind === 'turn-end') return typeof value.stopReason === 'string'
  if (value.kind === 'tool')
    return (
      Array.isArray(value.content) &&
      value.content.every(validToolContent) &&
      typeof value.title === 'string' &&
      (value.toolName === null || typeof value.toolName === 'string') &&
      typeof value.startedAt === 'string' &&
      (value.output === undefined || typeof value.output === 'string') &&
      (value.media === undefined ||
        (Array.isArray(value.media) && value.media.every(isHiggsfieldMedia))) &&
      ['pending', 'in_progress', 'completed', 'failed'].includes(String(value.status))
    )
  return (
    (value.kind === 'user' || value.kind === 'agent' || value.kind === 'thought') &&
    (value.createdAt === undefined ||
      (typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt)))) &&
    (value.durationMs === undefined ||
      (typeof value.durationMs === 'number' &&
        Number.isFinite(value.durationMs) &&
        value.durationMs >= 0)) &&
    Array.isArray(value.content) &&
    value.content.every(validBlock)
  )
}
