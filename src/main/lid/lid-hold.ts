import { t } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import type { LidPutBack, LidStatus, PowerSource, Settings } from '../../shared/types'
import { addLidHolder, anotherLidHolder, removeLidHolder, type LidHolder } from './lid-holders'
import type { LidChoice } from './lid-plan'

/** What one system changes to keep work going with the lid closed; only LidHold calls it. */
export interface LidBackend {
  /** Whether the choice holds on the power source now; one that does not lets go while still chosen. */
  wants(choice: LidChoice): boolean
  /**
   * Holds the choice it wants, as a holder; called again when the power source changes. `alone`: no
   * other live Moly holds, so anything left changed is from a Moly that ended. With `held` false this
   * process leaves the holders.
   */
  apply(choice: LidChoice, alone: boolean): { held: boolean; status: LidStatus }
  /** Puts back what Moly changed; null when nothing was left changed. */
  restore(reason: 'hold-end' | 'after-exit' | 'power'): LidPutBack | null
  /** This process stops holding and leaves what is held to another live Moly. */
  leave?(): void
}

export interface LidHoldDeps {
  backend: LidBackend
  holders: string
  self: LidHolder
  alive: (holder: LidHolder) => boolean
  log: (event: string) => void
  publish: (status: LidStatus) => void
  onError: (message: string) => void
  graceMs?: number
}

type LidSettings = Pick<Settings, 'keepAwake' | 'lidClosed'>

// A burst of power events while the adapter is plugged in or out settles within this.
const POWER_SETTLE_MS = 5_000

/**
 * Keeps the lid from stopping work while agents work and for the grace period after, as the author
 * chose, and puts back what they had when the hold ends. "Keep computer awake" On alone never holds the
 * lid: an idle Moly in the tray leaves the lid to sleep.
 */
export class LidHold {
  private settings: LidSettings = { keepAwake: 'agent', lidClosed: 'sleep' }
  private working = false
  // The choice of the hold under way, held or not; it is tried once until the hold ends or the power
  // source changes, as each try runs powercfg or pmset on the main thread.
  private engaged: LidChoice | null = null
  // This process is in the holders and may have a backup to put back.
  private holding = false
  // The choice the author put back by hand: it is not held again until this work ends.
  private putBackChoice: LidChoice | null = null
  private releaseTimer: ReturnType<typeof setTimeout> | null = null
  private powerTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private status: LidStatus = { state: 'untouched' }

  constructor(private readonly deps: LidHoldDeps) {}

  current(): LidStatus {
    return this.status
  }

  /**
   * Puts back a lid left changed by a Moly that ended without putting it back, unless another holds it.
   * Returns what it went back to, for the one notice at start.
   */
  restoreLeftOver(): LidPutBack | null {
    return this.restore(true)
  }

  onState(working: boolean, settings: LidSettings): void {
    this.working = working
    this.settings = settings
    this.refresh()
  }

  /** Puts the lid back now, for the author; the choice holds again with the next work. */
  putBack(): void {
    if (this.disposed || !this.holding || !this.engaged) return
    if (this.anotherHolder()) {
      this.deps.onError(t('errors.lidHeldElsewhere'))
      return
    }
    // In the grace period the work has already ended, so the next work holds the lid again.
    this.putBackChoice = this.working ? this.engaged : null
    this.clearRelease()
    this.end()
  }

  /**
   * Holds the choice again once the author allowed what it lacked: the hold under way tries again, and one
   * put back when the permission was removed during this work starts again.
   */
  retry(): void {
    if (this.disposed) return
    this.putBackChoice = null
    if (this.engaged) this.apply(this.engaged)
    else this.refresh()
  }

  /**
   * Holds the choice again for the power source now. Going on battery is held at once; the adapter only
   * once the power settles, so a burst of events never switches back and forth.
   */
  powerChanged(source: PowerSource): void {
    if (this.disposed) return
    this.clearPower()
    const reapply = (): void => {
      this.powerTimer = null
      if (!this.disposed && this.engaged) this.apply(this.engaged)
    }
    if (source === 'dc') reapply()
    else this.powerTimer = setTimeout(reapply, POWER_SETTLE_MS)
  }

  /** Puts the lid back synchronously, so it is done before Moly exits. */
  dispose(): void {
    this.disposed = true
    this.clearRelease()
    this.clearPower()
    this.end()
  }

  private refresh(): void {
    if (this.disposed) return
    const choice = this.settings.keepAwake === 'off' ? 'sleep' : this.settings.lidClosed
    if (!this.working || choice !== this.putBackChoice) this.putBackChoice = null
    if (choice === 'sleep') {
      this.clearRelease()
      this.end()
    } else if (this.working) {
      this.clearRelease()
      if (choice !== this.putBackChoice) this.engage(choice)
    } else if (this.engaged && this.engaged !== choice) {
      // No agent works in the grace period, so a new choice ends the old hold now and applies with the
      // next work.
      this.clearRelease()
      this.end()
    } else if (this.engaged && !this.releaseTimer) {
      this.releaseTimer = setTimeout(() => {
        this.releaseTimer = null
        this.end()
      }, this.deps.graceMs ?? 120_000)
    }
  }

  // A new choice mid-hold puts the lid back first, so the next change backs up the user's own value
  // instead of replacing the backup.
  private engage(choice: LidChoice): void {
    if (this.engaged === choice) return
    this.end()
    this.engaged = choice
    this.apply(choice)
  }

  private apply(choice: LidChoice): void {
    if (!this.deps.backend.wants(choice)) {
      this.letGo()
      return
    }
    try {
      addLidHolder(this.deps.holders, this.deps.self)
      this.holding = true
      const { held, status } = this.deps.backend.apply(choice, !this.anotherHolder())
      if (!held) this.leave()
      this.publish(status)
    } catch (error) {
      this.fail('set', error)
      this.publish({ state: 'untouched' })
    }
  }

  // The power source no longer allows the choice, which stays engaged. Leaving the holders before looking
  // at the others means that of two Molys letting go at once, the later one sees neither and puts back.
  // A put back that fails leaves the marker and the watchdog to put it back.
  private letGo(): void {
    try {
      this.leave()
      if (this.anotherHolder()) {
        this.deps.backend.leave?.()
        this.deps.log('kept for another Moly')
        this.publish({ state: 'untouched' })
        return
      }
      const putBack = this.deps.backend.restore('power')
      if (putBack) this.publish(putBack)
      else this.clearHoldState()
    } catch (error) {
      this.fail('restore', error)
    }
  }

  private leave(): void {
    this.holding = false
    removeLidHolder(this.deps.holders, this.deps.self.pid)
  }

  private end(): void {
    this.engaged = null
    this.clearPower()
    if (this.holding) this.restore(false)
    else this.clearHoldState()
  }

  private clearHoldState(): void {
    if (!SHOWN_AFTER_HOLD.includes(this.status.state)) this.publish({ state: 'untouched' })
  }

  // A restore that fails keeps this process a holder, so Quit or the next hold's end tries again.
  private restore(afterExit: boolean): LidPutBack | null {
    try {
      if (this.anotherHolder()) {
        this.deps.backend.leave?.()
        this.leave()
        this.deps.log('kept for another Moly')
        if (!afterExit) this.publish({ state: 'untouched' })
        return null
      }
      const putBack = this.deps.backend.restore(afterExit ? 'after-exit' : 'hold-end')
      this.leave()
      if (!putBack) {
        if (!afterExit) this.publish({ state: 'untouched' })
        return null
      }
      this.publish(putBack)
      return putBack
    } catch (error) {
      this.fail('restore', error)
      return null
    }
  }

  private anotherHolder(): boolean {
    // A holder Moly cannot read does not hold: the lid goes back rather than stay changed for good.
    return anotherLidHolder(this.deps.holders, this.deps.self.pid, this.deps.alive, (error) =>
      this.deps.onError(messageOf(error))
    )
  }

  private fail(step: 'set' | 'restore', error: unknown): void {
    this.deps.log(`${step} failed`)
    this.deps.onError(messageOf(error))
  }

  private publish(status: LidStatus): void {
    this.status = status
    this.deps.publish(status)
  }

  private clearRelease(): void {
    if (this.releaseTimer) clearTimeout(this.releaseTimer)
    this.releaseTimer = null
  }

  private clearPower(): void {
    if (this.powerTimer) clearTimeout(this.powerTimer)
    this.powerTimer = null
  }
}

// What stays shown once nothing is held; any other state told only of the hold.
const SHOWN_AFTER_HOLD: readonly LidStatus['state'][] = ['untouched', 'restored', 'sleep-on']
