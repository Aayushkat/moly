import { t } from '../../renderer/src/strings/t'
import type { PromptOutcome } from '../../shared/types'
import { sleepHeldByMoly } from './mac-sleep-hold'
import {
  installSleepPermission,
  removeSleepPermission,
  sleepPermissionAllowed,
  type RunProgram
} from './sleep-permission'

export interface SleepSwitchDeps {
  run: RunProgram
  /** See macSleepMarker. */
  marker: string
  /** The permission is in place, so a hold that lacked it holds now. */
  allowedNow: () => void
  /** The permission is gone and sleep is on again, so a hold under way lets go. */
  removedNow: () => void
}

/** The author's permission for Moly to switch Mac sleep, as Settings reads and changes it. */
export interface SleepSwitch {
  allowed(): Promise<boolean>
  allow(): Promise<PromptOutcome>
  remove(): Promise<PromptOutcome>
  /** Closes an administrator prompt still open, so it does not outlive Moly. */
  dispose(): void
}

export function macSleepSwitch(deps: SleepSwitchDeps): SleepSwitch {
  const quit = new AbortController()
  let prompting = false
  // One administrator prompt at a time: a second would race the first over the same file.
  const prompt = async (
    ask: () => Promise<PromptOutcome>,
    done: () => void
  ): Promise<PromptOutcome> => {
    if (prompting) throw new Error(t('errors.macSleepPromptOpen'))
    prompting = true
    try {
      const outcome = await ask()
      if (outcome === 'done') done()
      return outcome
    } finally {
      prompting = false
    }
  }
  return {
    allowed: () => sleepPermissionAllowed(deps.run),
    allow: () => prompt(() => installSleepPermission(deps.run, quit.signal), deps.allowedNow),
    remove: () =>
      prompt(
        () => removeSleepPermission(deps.run, sleepHeldByMoly(deps.marker), quit.signal),
        deps.removedNow
      ),
    dispose: () => quit.abort()
  }
}
