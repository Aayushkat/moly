import type { LidBackend } from './lid-hold'
import { applyLid, restoreLid, type LidDeps } from './lid-action'
import { lidSources, lidValuesText, restoredEvent } from './lid-log'

/** Holds Windows' lid action at Do nothing for the choice, and puts back what the user had. */
export function lidActionBackend(
  lid: LidDeps,
  pid: number,
  log: (event: string) => void
): LidBackend {
  return {
    // Windows keeps a lid action for each power source, so the choice holds on both.
    wants: () => true,
    apply(choice, alone) {
      // Another Moly of this user may have died holding the lid since this one started.
      if (alone) {
        const left = restoreLid(lid)
        if (left) log(restoredEvent('left-over', left))
      }
      const result = applyLid(lid, choice, pid)
      switch (result.kind) {
        case 'applied':
        case 'backup-exists': {
          // backup-exists: another live Moly holds the lid, and its backup says what Windows does now.
          const { scheme, original, set } = result.backup
          const shared = result.kind === 'backup-exists' ? ' shared' : ''
          log(
            `set${shared} choice=${choice} scheme=${scheme} original=${lidValuesText(original)} set=${lidValuesText(set)}`
          )
          return { held: true, status: { state: 'holding', sources: lidSources(set), original } }
        }
        case 'unchanged':
          log(`unchanged choice=${choice}`)
          return { held: false, status: { state: 'untouched' } }
        case 'refused':
          log(`refused choice=${choice} sources=${result.sources.join(',')}`)
          return { held: false, status: { state: 'refused', sources: result.sources } }
      }
    },
    restore(reason) {
      const restored = restoreLid(lid)
      if (!restored) return null
      log(restoredEvent(reason, restored))
      return { state: 'restored', original: restored.backup.original }
    }
  }
}
