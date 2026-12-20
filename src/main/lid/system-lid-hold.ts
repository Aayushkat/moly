import { existsSync } from 'node:fs'
import type { Platform } from '../../shared/platform'
import type { LidStatus, PowerSource } from '../../shared/types'
import { lidActionBackend } from './lid-action-backend'
import { LidHold } from './lid-hold'
import { holderAlive, lidHoldersDir, macHolderAlive, type LidHolder } from './lid-holders'
import { lidEventLog } from './lid-log'
import { lidSystem } from './lid-system'
import { lidWatchdog } from './lid-watchdog'
import { SUDOERS_FILE } from './mac-sleep'
import { macSleepBackend, macSleepMarker } from './mac-sleep-hold'
import { startSleepWatchdog, systemRunSync, systemSpawnWatchdog } from './pmset'

export interface SystemLidHoldDeps {
  platform: Platform
  self: LidHolder
  // The bundled Windows lid watchdog, run as Node by nodeRunner.
  watchdogScript: string
  nodeRunner: string
  startLog: string
  writeLog: (line: string) => void
  powerSource: () => PowerSource
  publish: (status: LidStatus) => void
  onError: (message: string) => void
}

/** The lid hold of the system Moly runs on: Windows' lid action, or Mac sleep. */
export function systemLidHold(o: SystemLidHoldDeps): LidHold {
  const log = lidEventLog(o.writeLog, o.powerSource)
  const shared = { self: o.self, log, onError: o.onError }
  if (o.platform === 'windows') {
    const lid = lidSystem(process.env)
    const watchdogHolding = lidWatchdog({
      script: o.watchdogScript,
      execPath: o.nodeRunner,
      self: o.self,
      log: o.startLog,
      onError: o.onError
    })
    return new LidHold({
      ...shared,
      backend: lidActionBackend(lid, o.self.pid, log),
      holders: lidHoldersDir(lid.backupFile),
      alive: holderAlive,
      publish: (status) => {
        watchdogHolding(status.state === 'holding')
        o.publish(status)
      }
    })
  }
  const marker = macSleepMarker()
  return new LidHold({
    ...shared,
    backend: macSleepBackend({
      run: systemRunSync,
      marker,
      permitted: () => existsSync(SUDOERS_FILE),
      powerSource: o.powerSource,
      startWatchdog: (lost) => startSleepWatchdog(systemSpawnWatchdog, marker, lost),
      log,
      onError: o.onError
    }),
    holders: lidHoldersDir(marker),
    alive: macHolderAlive,
    publish: o.publish
  })
}
