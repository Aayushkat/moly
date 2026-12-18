import type { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { t } from '../renderer/src/strings/t'

export interface BuildIdentity {
  builtAt: string
}

export function newerBuild(running: BuildIdentity, installed: BuildIdentity): boolean {
  return Date.parse(installed.builtAt) > Date.parse(running.builtAt)
}

export async function readBuild(file: string): Promise<BuildIdentity | null> {
  let value: unknown
  try {
    value = JSON.parse(await readFile(file, 'utf8'))
  } catch (cause) {
    if (cause instanceof Error && 'code' in cause && cause.code === 'ENOENT') return null
    throw new Error(t('quit.checkFailed'), { cause })
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    !('builtAt' in value) ||
    typeof value.builtAt !== 'string'
  )
    throw new Error(t('quit.checkFailed'))
  return { builtAt: value.builtAt }
}

const CHECK_INTERVAL_MS = 180_000

export class InstalledBuild {
  private checkedAt = -Infinity
  private disposed = false
  available = false
  constructor(
    private readonly deps: {
      running: BuildIdentity
      read: () => Promise<BuildIdentity | null>
      changed: () => void
      report: (error: unknown) => void
    }
  ) {}

  async check(now = Date.now()): Promise<void> {
    if (this.disposed || now - this.checkedAt < CHECK_INTERVAL_MS) return
    this.checkedAt = now
    try {
      const installed = await this.deps.read()
      if (this.disposed) return
      const available = installed !== null && newerBuild(this.deps.running, installed)
      if (available !== this.available) {
        this.available = available
        this.deps.changed()
      }
    } catch (error) {
      if (!this.disposed) this.deps.report(error)
    }
  }

  watch(window: Pick<EventEmitter, 'on' | 'removeListener'>): () => void {
    const check = (): void => {
      void this.check()
    }
    window.on('focus', check)
    const timer = setInterval(check, CHECK_INTERVAL_MS)
    check()
    return () => {
      clearInterval(timer)
      window.removeListener('focus', check)
      this.dispose()
    }
  }

  dispose(): void {
    this.disposed = true
  }
}
