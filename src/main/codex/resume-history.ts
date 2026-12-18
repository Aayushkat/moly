import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises'
import { constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { isRecord } from '../../shared/record'
import { t } from '../../renderer/src/strings/t'
import { writeAtomically } from '../atomic-write'
import { historyDirsFor, withSharedHistory } from '../accounts/history-share'
import { unlessCode } from '../errno'

export function rejectedEncryptedReasoning(error: unknown): boolean {
  const seen = new Set<unknown>()
  const text =
    JSON.stringify(error, (_key, value: unknown) => {
      if (value !== null && typeof value === 'object') {
        if (seen.has(value)) return undefined
        seen.add(value)
      }
      return value instanceof Error
        ? { message: value.message, cause: value.cause, data: Reflect.get(value, 'data') }
        : value
    }) ?? ''
  return /invalid_encrypted_content|(?=.*(?:encrypted (?:reasoning|content|item)|reasoning.{0,30}encrypt))(?=.*(?:invalid|reject|cannot|could not|failed|unable|decryption error))/i.test(
    text
  )
}

export function codexResumeAction(error: unknown, dropped: boolean): 'drop-reasoning' | 'handoff' {
  return !dropped && rejectedEncryptedReasoning(error) ? 'drop-reasoning' : 'handoff'
}

function encryptedReasoning(value: unknown): boolean {
  return (
    isRecord(value) && value.type === 'reasoning' && typeof value.encrypted_content === 'string'
  )
}

export function withoutEncryptedReasoning(text: string): string {
  return text
    .split('\n')
    .flatMap((line) => {
      if (!line.trim()) return [line]
      const row: unknown = JSON.parse(line)
      if (!isRecord(row)) return [line]
      if (row.type === 'response_item' && encryptedReasoning(row.payload)) return []
      if (
        row.type === 'compacted' &&
        isRecord(row.payload) &&
        Array.isArray(row.payload.replacement_history)
      ) {
        return [
          JSON.stringify({
            ...row,
            payload: {
              ...row.payload,
              replacement_history: row.payload.replacement_history.filter(
                (item: unknown) => !encryptedReasoning(item)
              )
            }
          })
        ]
      }
      return [line]
    })
    .join('\n')
}

export async function dropEncryptedReasoning(home: string, threadId: string): Promise<void> {
  await withSharedHistory(home, async () => {
    const files: string[] = []
    async function visit(dir: string): Promise<void> {
      for (const entry of await unlessCode('ENOENT', [], readdir(dir, { withFileTypes: true }))) {
        const file = join(dir, entry.name)
        if (entry.isDirectory()) await visit(file)
        else if (entry.isFile() && entry.name.endsWith(`-${threadId}.jsonl`)) files.push(file)
      }
    }
    for (const dir of historyDirsFor('codex')) await visit(join(home, dir))
    if (files.length !== 1) throw new Error(t('switching.codexHistoryUnavailable'))
    const file = files[0]
    const original = await readFile(file, 'utf8')
    let cleaned: string
    try {
      const meta: unknown = JSON.parse(original.split('\n').find((line) => line.trim()) ?? '')
      if (
        !isRecord(meta) ||
        meta.type !== 'session_meta' ||
        !isRecord(meta.payload) ||
        meta.payload.id !== threadId
      )
        throw new Error(t('switching.codexHistoryUnavailable'))
      cleaned = withoutEncryptedReasoning(original)
    } catch (cause) {
      throw new Error(t('switching.codexHistoryUnavailable'), { cause })
    }
    if (cleaned === original) throw new Error(t('switching.codexHistoryUnavailable'))
    const backupDir = join(home, '.moly-reasoning-backups')
    await mkdir(backupDir, { recursive: true, mode: 0o700 })
    await copyFile(file, join(backupDir, `${randomUUID()}.jsonl`), constants.COPYFILE_EXCL)
    await writeAtomically(file, cleaned)
  })
}
