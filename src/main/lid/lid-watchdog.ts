import { t } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import { spawnDetached, type ChildProcess } from '../process/spawn'
import { restoreLid, type LidDeps, type Restored } from './lid-action'
import { anotherLidHolder, type LidHolder } from './lid-holders'

export interface AbandonedLidDeps {
  lid: LidDeps
  holders: string
  alive: (holder: LidHolder) => boolean
  running: (pid: number) => boolean
  unreadable: (error: unknown) => void
}

/**
 * Puts back the lid a Moly left changed: for the watchdog of `gone`, once that pid ended, or for the
 * uninstaller with null. Nothing is touched while another Moly holds the lid. The watchdog also leaves a
 * backup a later, running Moly made: a fast restart can hold the lid again before the watchdog wakes.
 */
export function restoreAbandonedLid(deps: AbandonedLidDeps, gone: number | null): Restored | null {
  // Pid 0 is no Moly, so every holder is looked at and the file of the one that ended is removed. Looked
  // at once, as it runs PowerShell for each live holder: a Moly that starts later replaces the backup
  // before it changes the lid, which restoreLid's re-reads catch.
  if (anotherLidHolder(deps.holders, 0, deps.alive, deps.unreadable)) return null
  return restoreLid(
    deps.lid,
    (backup) => gone === null || backup.pid === gone || !deps.running(backup.pid)
  )
}

export interface WatchedEnd {
  running: (pid: number) => boolean
  alive: (holder: LidHolder) => boolean
  sleep: (ms: number) => Promise<void>
}

const POLL_MS = 1000
// Telling the start time runs PowerShell, so it is checked once a minute, not on every poll.
const START_CHECK_POLLS = 60

/** Resolves once the watched Moly ended, its pid gone or given to a later process. */
export async function watchedEnd(moly: LidHolder, o: WatchedEnd): Promise<void> {
  for (let poll = 1; o.running(moly.pid); poll++) {
    if (poll % START_CHECK_POLLS === 0 && !o.alive(moly)) return
    await o.sleep(POLL_MS)
  }
}

export type WatchdogArgs = { kind: 'watch'; moly: LidHolder; log: string } | { kind: 'restore' }

const POSITIVE = /^[1-9]\d*$/

export function watchdogArgs(argv: readonly string[]): WatchdogArgs | null {
  if (argv.length === 1 && argv[0] === '--restore') return { kind: 'restore' }
  const [pid, startedAt, log, ...rest] = argv
  if (!pid || !POSITIVE.test(pid) || !startedAt || !POSITIVE.test(startedAt)) return null
  if (!log || rest.length > 0) return null
  return { kind: 'watch', moly: { pid: Number(pid), startedAt: Number(startedAt) }, log }
}

export interface LidWatchdogStart {
  // The bundled watchdog script and the app's own executable, which runs it as Node.
  script: string
  execPath: string
  self: LidHolder
  log: string
  onError: (message: string) => void
}

/**
 * The watchdog of this Moly runs while it holds the lid: `holding(true)` starts it once, `holding(false)`
 * stops it. One that ended on its own is started again with the next hold.
 */
export function lidWatchdog(o: LidWatchdogStart): (holding: boolean) => void {
  let child: ChildProcess | null = null
  const failed = (error: unknown): void =>
    o.onError(t('errors.lidWatchdogNotStarted', { reason: messageOf(error) }))
  return (holding) => {
    if (!holding) {
      child?.kill()
      child = null
      return
    }
    if (child) return
    const { pid, startedAt } = o.self
    let started: ChildProcess
    try {
      started = spawnDetached(o.execPath, [o.script, String(pid), String(startedAt), o.log], {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1'
      })
    } catch (error) {
      failed(error)
      return
    }
    const forget = (): void => {
      if (child === started) child = null
    }
    started.once('error', (error) => {
      forget()
      failed(error)
    })
    started.once('exit', forget)
    started.unref()
    child = started
  }
}
