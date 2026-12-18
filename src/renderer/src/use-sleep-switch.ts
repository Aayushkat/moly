import { useCallback, useEffect, useRef, useState } from 'react'
import type { LidStatus, PromptOutcome } from '../../shared/types'
import type { SleepSwitchState } from './lid-view'
import { run } from './store'

export interface SleepSwitchView extends SleepSwitchState {
  /** Removing the permission is under way. */
  removing: boolean
  /** Asks for the permission; true once it is in place. */
  allow: () => Promise<boolean>
  /** Takes the permission away; true once it is gone. */
  remove: () => Promise<boolean>
}

/**
 * The Mac sleep permission. It is read once, after Allow or Remove, and when a status says it may have
 * changed outside Moly; never off a Mac.
 */
export function useSleepSwitch(mac: boolean, lidState: LidStatus['state']): SleepSwitchView {
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const [asking, setAsking] = useState(false)
  const [removing, setRemoving] = useState(false)
  // Only the latest read is kept, as reads may answer out of order.
  const reads = useRef(0)
  const refresh = useCallback(() => {
    const read = ++reads.current
    run(
      window.moly.sleepSwitchAllowed().then((now) => {
        if (read === reads.current) setAllowed(now)
      })
    )
  }, [])
  const lacking = lidState === 'needs-permission' || lidState === 'sudo-refused'
  useEffect(() => {
    if (mac) refresh()
  }, [mac, lacking, refresh])

  const prompt =
    (setBusy: (busy: boolean) => void, ask: () => Promise<PromptOutcome>, after: boolean) =>
    async (): Promise<boolean> => {
      setBusy(true)
      try {
        const done = (await ask()) === 'done'
        if (done) setAllowed(after)
        return done
      } finally {
        setBusy(false)
        refresh()
      }
    }
  return {
    mac,
    allowed,
    asking,
    removing,
    allow: prompt(setAsking, () => window.moly.allowSleepSwitch(), true),
    remove: prompt(setRemoving, () => window.moly.removeSleepSwitch(), false)
  }
}
