import { isDeepStrictEqual } from 'node:util'
import { t } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import type { LidValues, PowerSource } from '../../shared/types'
import { unlinkGoneSync } from '../errno'
import { createLidBackup, readLidBackup, type LidBackup } from './lid-backup'
import { lidRestores, lidTargets, refusedSources, type LidChoice } from './lid-plan'
import { readActiveScheme, readLid, readSchemes, writeLid, type Powercfg } from './powercfg'

export interface LidDeps {
  run: Powercfg
  backupFile: string
}

export type ApplyResult =
  | { kind: 'applied'; backup: LidBackup }
  // The lid already does nothing for this choice: nothing was written and no backup kept.
  | { kind: 'unchanged' }
  // Windows kept its own value, e.g. a setting the organisation manages. What did change is put back.
  | { kind: 'refused'; sources: PowerSource[] }
  // A backup from an earlier change is left; it is restored before the lid is changed again.
  | { kind: 'backup-exists'; backup: LidBackup }

/** Sets the active scheme's lid action to Do nothing for the choice, after backing up what it was. */
export function applyLid(deps: LidDeps, choice: LidChoice, pid: number): ApplyResult {
  const left = readLidBackup(deps.backupFile)
  if (left) return { kind: 'backup-exists', backup: left }
  const scheme = readActiveScheme(deps.run)
  const original = readLid(deps.run, scheme)
  const set = lidTargets(choice, original)
  if (Object.keys(set).length === 0) return { kind: 'unchanged' }
  const backup: LidBackup = { scheme, original, set, pid }
  if (!createLidBackup(deps.backupFile, backup)) {
    // Another instance saved its backup in between. A name taken by anything unreadable is not one.
    const winner = readLidBackup(deps.backupFile)
    if (winner) return { kind: 'backup-exists', backup: winner }
    throw new Error(t('errors.lidBackupUnreadable', { path: deps.backupFile }))
  }
  try {
    writeLid(deps.run, scheme, set, true)
  } catch (error) {
    try {
      restoreLid(deps)
    } catch (restoreError) {
      // The backup stays for the next restore. The write's error leads; the restore's is its cause.
      throw new AggregateError([error], messageOf(error), { cause: restoreError })
    }
    throw error
  }
  const refused = refusedSources(set, readLid(deps.run, scheme))
  if (refused.length === 0) return { kind: 'applied', backup }
  restoreLid(deps)
  return { kind: 'refused', sources: refused }
}

export interface Restored {
  backup: LidBackup
  restored: Partial<LidValues>
}

/**
 * Puts the backed-up values back into the scheme they came from, where they are still what Moly set,
 * then deletes the backup. Null when there is no backup, or one `restorable` leaves alone. A scheme
 * deleted since has nothing to restore. Right before it writes and before it deletes, the backup is read
 * again and must still be the same one `restorable` allows, as another Moly may replace it meanwhile.
 */
export function restoreLid(
  deps: LidDeps,
  restorable: (backup: LidBackup) => boolean = () => true
): Restored | null {
  const backup = readLidBackup(deps.backupFile)
  if (!backup || !restorable(backup)) return null
  const still = (): boolean => {
    const now = readLidBackup(deps.backupFile)
    return now !== null && isDeepStrictEqual(now, backup) && restorable(now)
  }
  let restored: Partial<LidValues> = {}
  if (readSchemes(deps.run).includes(backup.scheme)) {
    const writes = lidRestores(backup.original, backup.set, readLid(deps.run, backup.scheme))
    const active = readActiveScheme(deps.run) === backup.scheme
    if (!still()) return null
    writeLid(deps.run, backup.scheme, writes, active)
    restored = writes
  }
  if (!still()) return null
  unlinkGoneSync(deps.backupFile)
  return { backup, restored }
}
