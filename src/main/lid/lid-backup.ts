import { randomUUID } from 'node:crypto'
import {
  closeSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeSync
} from 'node:fs'
import { userInfo } from 'node:os'
import { dirname, join, win32 } from 'node:path'
import { z } from 'zod'
import { t } from '../../renderer/src/strings/t'
import { fileFailed, hasCode, unlinkGoneSync } from '../errno'
import { GUID_PATTERN } from './powercfg'

const lidIndex = z.number().int().min(0)

const backupSchema = z.object({
  scheme: z.string().regex(new RegExp(`^${GUID_PATTERN}$`)),
  original: z.object({ ac: lidIndex, dc: lidIndex }),
  set: z.object({ ac: lidIndex.optional(), dc: lidIndex.optional() }),
  pid: z.number().int().positive()
})

/** The lid action a user had before Moly changed it, what Moly set, and the Moly process that set it. */
export type LidBackup = z.infer<typeof backupSchema>

/**
 * One file per Windows user, in the profile the system records for the account: every Moly instance of
 * this user shares it whatever MOLY_USER_DATA, profile folder or USERPROFILE it runs with, and the
 * uninstaller finds it under its own $LOCALAPPDATA.
 */
export function lidBackupFile(home = userInfo().homedir): string {
  return win32.join(home, 'AppData', 'Local', 'Moly Lab', 'lid-action-backup.json')
}

export function readLidBackup(file: string): LidBackup | null {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return null
    throw fileFailed(file, error)
  }
  const unreadable = new Error(t('errors.lidBackupUnreadable', { path: file }))
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw unreadable
  }
  const backup = backupSchema.safeParse(parsed)
  if (!backup.success) throw unreadable
  return backup.data
}

/**
 * Writes the backup only when none exists, so a first backup is never replaced; false when one does. The
 * text is flushed to a temporary file that is then linked to the name, so a power loss never leaves a
 * cut-off backup, and the link fails when the name is taken.
 */
export function createLidBackup(file: string, backup: LidBackup): boolean {
  const temporary = join(dirname(file), `.${randomUUID()}.tmp`)
  try {
    mkdirSync(dirname(file), { recursive: true })
    const fd = openSync(temporary, 'wx', 0o600)
    try {
      writeSync(fd, JSON.stringify(backup))
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    linkSync(temporary, file)
    return true
  } catch (error) {
    if (hasCode(error, 'EEXIST')) return false
    throw fileFailed(file, error)
  } finally {
    unlinkGoneSync(temporary)
  }
}
