import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileFailed, hasCode, unlinkGoneSync } from '../errno'
import { processStartedAtSync } from '../process/process-table'
import { macStartedAt } from '../process/mac-process-start'
import { isAlive } from '../self-update/install-ops'

/** A Moly process that relies on the lid backup, told apart from a later process with its pid by its start. */
export interface LidHolder {
  pid: number
  startedAt: number
}

// Moly measures its own start from when Node began, a little after the system created the process; ps
// tells a Mac process's start to the second.
const START_TOLERANCE_MS = 60_000

/**
 * The holders, one file per pid holding its start time, in a folder next to the backup. Every instance of
 * the user shares the backup, so it goes back only when no other live holder is left: one instance
 * finishing never undoes the lid while another still works.
 */
export function lidHoldersDir(backupFile: string): string {
  return join(dirname(backupFile), 'lid-holders')
}

// Written to a temporary name, which is no pid, and renamed: another Moly never reads it half-written.
export function addLidHolder(dir: string, holder: LidHolder): void {
  const file = join(dir, String(holder.pid))
  const temporary = join(dir, `.${randomUUID()}.tmp`)
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(temporary, String(holder.startedAt), { mode: 0o600, flag: 'wx' })
    renameSync(temporary, file)
  } catch (error) {
    const failed = fileFailed(file, error)
    try {
      unlinkGoneSync(temporary)
    } catch (cleanup) {
      // The write's error leads; the left temporary file is its cause.
      throw new AggregateError([failed], failed.message, { cause: cleanup })
    }
    throw failed
  }
}

export function removeLidHolder(dir: string, pid: number): void {
  unlinkGoneSync(join(dir, String(pid)))
}

/**
 * Whether a holder other than pid still runs. The file of a holder that is gone, its pid ended or taken by
 * a later process, is removed; a file without a start is passed over and kept. An entry that cannot be
 * read or told apart is no holder and goes to `unreadable`, as does a file that will not go away.
 */
export function anotherLidHolder(
  dir: string,
  pid: number,
  alive: (holder: LidHolder) => boolean,
  unreadable: (error: unknown) => void
): boolean {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return false
    unreadable(fileFailed(dir, error))
    return false
  }
  return names.some((name) => {
    const holder = Number(name)
    if (!Number.isSafeInteger(holder) || holder <= 0 || holder === pid) return false
    const file = join(dir, name)
    try {
      const startedAt = readStart(file)
      if (startedAt === null) return false
      if (alive({ pid: holder, startedAt })) return true
      unlinkGoneSync(file)
    } catch (error) {
      unreadable(error)
    }
    return false
  })
}

function readStart(file: string): number | null {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return null
    throw fileFailed(file, error)
  }
  return /^[1-9]\d*$/.test(text) ? Number(text) : null
}

/** The pid runs and the system created it when the holder started; Windows' start by default. */
export function holderAlive(
  holder: LidHolder,
  startedAt: (pid: number) => number | null = processStartedAtSync
): boolean {
  if (!isAlive(holder.pid)) return false
  const started = startedAt(holder.pid)
  return started !== null && Math.abs(started - holder.startedAt) <= START_TOLERANCE_MS
}

export const macHolderAlive = (holder: LidHolder): boolean => holderAlive(holder, macStartedAt)
