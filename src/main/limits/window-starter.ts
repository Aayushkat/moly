import { t } from '../../renderer/src/strings/t'
import { startsWindow, windowStarts } from '../../shared/limit-windows'
import type { AiAccount, LimitSnapshot, WindowStartStatus } from '../../shared/types'
import { ProcessGroupTerminationError } from '../agents/process-group'

const RETRY_MS = 60_000
const MAX_ATTEMPTS = 4

interface Job {
  account: AiAccount
  attempts: number
  timer?: ReturnType<typeof setTimeout>
  controller: AbortController
  pending?: Promise<void>
  failed: boolean
}

export class WindowStarter {
  private readonly jobs = new Map<string, Job>()
  private terminationFailure?: ProcessGroupTerminationError
  private stopped = false

  constructor(
    private readonly d: {
      now: () => number
      interval: (id: string) => number
      accounts: () => AiAccount[]
      refresh: (id: string) => Promise<LimitSnapshot | null>
      healthy: (id: string) => boolean
      frozen: (id: string) => boolean
      running: (id: string) => boolean
      send: (account: AiAccount, signal: AbortSignal) => Promise<void>
      status: (id: string, status: WindowStartStatus | undefined) => void
    }
  ) {}

  reconcile(): void {
    if (this.stopped) return
    const accounts = this.d.accounts().filter((a) => a.startWindow && startsWindow(a.vendor))
    for (const [id, job] of this.jobs) {
      if (accounts.some((a) => a.id === id && a.configDir === job.account.configDir)) continue
      clearTimeout(job.timer)
      job.controller.abort()
      if (!job.pending) this.jobs.delete(id)
      this.d.status(id, undefined)
    }
    for (const account of accounts) {
      if (this.jobs.has(account.id)) continue
      const job: Job = { account, attempts: 0, controller: new AbortController(), failed: false }
      this.jobs.set(account.id, job)
      this.schedule(job, 0)
    }
  }

  wake(): void {
    this.reconcile()
    for (const job of this.jobs.values()) if (!job.pending) this.schedule(job, 0)
  }

  async stop(): Promise<void> {
    this.stopped = true
    for (const job of this.jobs.values()) {
      clearTimeout(job.timer)
      job.controller.abort()
    }
    await Promise.all([...this.jobs.values()].map((job) => job.pending))
    this.jobs.clear()
    if (this.terminationFailure) throw this.terminationFailure
  }

  private schedule(job: Job, delay: number): void {
    clearTimeout(job.timer)
    if (this.stopped || job.failed || job.controller.signal.aborted) return
    job.timer = setTimeout(
      () => {
        const pending = this.check(job).finally(() => {
          job.pending = undefined
          if (job.controller.signal.aborted && this.jobs.get(job.account.id) === job) {
            this.jobs.delete(job.account.id)
            this.reconcile()
          }
        })
        job.pending = pending
      },
      Math.min(delay, 2_147_483_647)
    )
  }

  private async check(job: Job): Promise<void> {
    const { id } = job.account
    const signal = job.controller.signal
    let counted = false
    try {
      const before = await this.d.refresh(id)
      if (signal.aborted) return
      if (!before || before.stale || !this.d.healthy(id)) {
        this.schedule(job, this.d.interval(id))
        return
      }
      const windows = windowStarts(before)
      const due = windows.filter(({ at }) => at <= this.d.now())
      const reset = Math.min(...windows.map(({ at }) => at))
      if (due.length === 0) {
        job.attempts = 0
        this.schedule(job, Number.isFinite(reset) ? reset - this.d.now() : this.d.interval(id))
        return
      }
      if (this.d.frozen(id) || this.d.running(id)) {
        this.schedule(job, this.d.interval(id))
        return
      }
      job.attempts++
      counted = true
      const startedAt = new Date(this.d.now()).toISOString()
      await this.d.send(job.account, signal)
      if (signal.aborted) return
      const after = await this.d.refresh(id)
      if (signal.aborted) return
      const resets = after ? windowStarts(after) : []
      const verified = due.every(({ window }) =>
        resets.some((next) => next.window === window && next.at > this.d.now())
      )
      if (after && !after.stale && this.d.healthy(id) && verified) {
        const next = Math.min(...resets.map(({ at }) => at))
        const resetsAt = new Date(next).toISOString()
        job.attempts = 0
        this.d.status(id, { startedAt, resetsAt })
        this.schedule(job, next - this.d.now())
      } else this.retry(job)
    } catch (error) {
      if (error instanceof ProcessGroupTerminationError) {
        this.terminationFailure = error
        job.failed = true
        this.d.status(id, { error: error.message })
      } else if (!signal.aborted) {
        if (counted) this.retry(job, error instanceof Error ? error.message : undefined)
        else this.schedule(job, this.d.interval(id))
      }
    }
  }

  private retry(job: Job, error = t('limits.windowStartFailed')): void {
    if (job.attempts >= MAX_ATTEMPTS) {
      job.failed = true
      this.d.status(job.account.id, { error })
    } else this.schedule(job, RETRY_MS)
  }
}
