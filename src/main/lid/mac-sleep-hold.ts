import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import type { PowerSource } from '../../shared/types'
import { fileFailed, unlinkGoneSync } from '../errno'
import type { LidBackend } from './lid-hold'
import { choiceSources } from './lid-plan'
import { sleepWanted } from './mac-sleep'
import { readSleepDisabled, switchSleep, type RunSync, type SleepSwitchOutcome } from './pmset'

export interface MacSleepDeps {
  run: RunSync
  /** Exists while sleep is off because of a Moly of this user; see macSleepMarker. */
  marker: string
  /** Whether Moly's sudoers drop-in is in place; without it Moly does not try to switch sleep off. */
  permitted: () => boolean
  powerSource: () => PowerSource
  /** Starts the watchdog that switches sleep on and deletes the marker once Moly is gone; returns its stop. */
  startWatchdog: (lost: () => void) => () => void
  log: (event: string) => void
  onError: (message: string) => void
}

/**
 * One file per Mac user, whatever MOLY_USER_DATA a Moly runs with, so every instance tells sleep a Moly
 * switched off from sleep the user did. Written before sleep goes off and deleted after it is back on: one
 * left at start means a Moly ended with sleep off.
 */
export function macSleepMarker(home = userInfo().homedir): string {
  return join(home, 'Library', 'Application Support', 'Moly Lab', 'mac-sleep-off')
}

/** Whether sleep is off because of a Moly of this user, as its marker says. */
export function sleepHeldByMoly(marker: string): boolean {
  return existsSync(marker)
}

/**
 * Switches Mac sleep off while the choice holds on the power source now, and back on when it no longer
 * does or the hold ends. Sleep the user switched off is theirs: it is never switched on.
 */
export function macSleepBackend(deps: MacSleepDeps): LidBackend {
  let stopWatchdog: (() => void) | null = null
  const watch = (): void => {
    if (stopWatchdog) return
    const lost = (): void => {
      stopWatchdog = null
      deps.onError(t('errors.macSleepWatchdogStopped'))
    }
    try {
      stopWatchdog = deps.startWatchdog(lost)
    } catch (error) {
      deps.log(`sleep watchdog failed: ${messageOf(error)}`)
      lost()
    }
  }
  const unwatch = (): void => {
    stopWatchdog?.()
    stopWatchdog = null
  }
  const heldByMoly = (): boolean => sleepHeldByMoly(deps.marker)

  // Sleep is on again or never went off, so the marker and the watchdog go.
  const forget = (): void => {
    unlinkGoneSync(deps.marker)
    unwatch()
  }

  const switchOff = (): SleepSwitchOutcome => {
    try {
      mkdirSync(dirname(deps.marker), { recursive: true })
      writeFileSync(deps.marker, '', { mode: 0o600 })
    } catch (error) {
      throw fileFailed(deps.marker, error)
    }
    // Started before sleep goes off, so a crash right after the switch finds it running. One that cannot
    // start is reported, and the marker then puts sleep back at the next start.
    watch()
    try {
      if (switchSleep(deps.run, 'off') === 'switched') return 'switched'
    } catch (error) {
      // The marker stays until the hold ends, which deletes it as sleep is still on.
      unwatch()
      throw error
    }
    forget()
    return 'refused'
  }

  return {
    wants: (choice) => sleepWanted(choice, deps.powerSource()),
    apply(choice) {
      if (!readSleepDisabled(deps.run)) {
        if (!deps.permitted()) {
          deps.log(`sleep needs permission choice=${choice}`)
          return { held: false, status: { state: 'needs-permission' } }
        }
        if (switchOff() === 'refused') {
          deps.log(`sleep refused by sudo choice=${choice}`)
          return { held: false, status: { state: 'sudo-refused' } }
        }
        deps.log(`sleep off choice=${choice}`)
        return { held: true, status: { state: 'sleep-off', sources: [...choiceSources(choice)] } }
      }
      // Sleep off without the marker is the user's own, and stays theirs.
      if (!heldByMoly()) {
        deps.log(`sleep left to the user choice=${choice}`)
        return { held: false, status: { state: 'users-own' } }
      }
      // Off because of this Moly, another that still holds, or one that ended without its watchdog.
      watch()
      return { held: true, status: { state: 'sleep-off', sources: [...choiceSources(choice)] } }
    },
    restore(reason) {
      if (!heldByMoly()) {
        unwatch()
        return null
      }
      if (!readSleepDisabled(deps.run)) {
        forget()
        return null
      }
      // Without the permission sleep stays off: the marker and the watchdog stay for Quit or the next
      // start to try again.
      if (switchSleep(deps.run, 'on') === 'refused')
        throw new Error(t('errors.macSleepNotSwitchedOn'))
      forget()
      deps.log(`sleep on ${reason}`)
      return { state: 'sleep-on' }
    },
    leave: unwatch
  }
}
