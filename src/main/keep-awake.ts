import type { PowerSaveBlocker } from 'electron'
import type { ChildProcess } from './process/spawn'
import type { Settings, Session } from '../shared/types'
import { t } from '../renderer/src/strings/t'

export function sessionsKeepAwake(sessions: Pick<Session, 'status'>[]): boolean {
  return sessions.some((session) => session.status === 'running' || session.status === 'queued')
}

/**
 * Starts a hold on system sleep and returns its release. Throws when the hold cannot start; calls
 * `lost` when the hold ends on its own. The release throws when it could not release.
 */
export type HoldAwake = (lost: () => void) => () => void

type SpawnChild = (
  command: string,
  args: readonly string[],
  options: { stdio: 'ignore' }
) => ChildProcess

export function caffeinateHold(spawnChild: SpawnChild): HoldAwake {
  return (lost) => {
    // -w ties the hold to Moly's pid, so a crash cannot leave the Mac held awake.
    const child = spawnChild('/usr/bin/caffeinate', ['-i', '-s', '-w', String(process.pid)], {
      stdio: 'ignore'
    })
    const failed = (): void => {
      child.removeAllListeners()
      lost()
    }
    child.once('error', failed).once('exit', failed)
    return () => {
      child.removeAllListeners()
      if (!child.kill()) throw new Error('caffeinate did not stop')
    }
  }
}

// The blocker lives inside Moly's process and ends with it, so it never reports a lost hold.
// prevent-app-suspension keeps the system from idle sleep and lets the screen turn off, as caffeinate -i.
export function blockerHold(blocker: Pick<PowerSaveBlocker, 'start' | 'stop'>): HoldAwake {
  return () => {
    const id = blocker.start('prevent-app-suspension')
    return () => {
      blocker.stop(id)
    }
  }
}

export class KeepAwake {
  private mode: Settings['keepAwake'] = 'agent'
  private working = false
  private release: (() => void) | null = null
  private releaseTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(
    private readonly deps: {
      hold: HoldAwake
      graceMs?: number
      onError: (message: string) => void
    }
  ) {}

  setMode(mode: Settings['keepAwake']): void {
    this.mode = mode
    this.refresh()
  }

  onSessionsChanged(anyWorking: boolean): void {
    this.working = anyWorking
    this.refresh()
  }

  dispose(): void {
    this.disposed = true
    this.clearRelease()
    this.stop()
  }

  private refresh(): void {
    if (this.disposed) return
    if (this.mode === 'off') {
      this.clearRelease()
      this.stop()
    } else if (this.mode === 'on' || this.working) {
      this.clearRelease()
      this.start()
    } else if (this.release && !this.releaseTimer) {
      this.releaseTimer = setTimeout(() => {
        this.releaseTimer = null
        this.stop()
      }, this.deps.graceMs ?? 120_000)
    }
  }

  private start(): void {
    if (this.release) return
    try {
      this.release = this.deps.hold(() => {
        this.release = null
        this.clearRelease()
        this.reportError()
      })
    } catch {
      this.reportError()
    }
  }

  private clearRelease(): void {
    if (this.releaseTimer) clearTimeout(this.releaseTimer)
    this.releaseTimer = null
  }

  private stop(): void {
    const release = this.release
    if (!release) return
    this.release = null
    try {
      release()
    } catch {
      this.reportError()
    }
  }

  private reportError(): void {
    this.deps.onError(t('errors.keepAwakeFailed'))
  }
}
