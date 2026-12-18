import type { MolyEvent, ResumeReason, TurnOrigin } from '../../shared/types'
import { attemptsAfterStability, retryDelay, waitsForConnection } from './recovery-policy'

interface Recovery {
  reason: ResumeReason
  ready: boolean
  timer: NodeJS.Timeout | null
  announced: boolean
}

interface Budget {
  attempts: number
  completedAt: number | null
  dispatchedAt: number | null
}

export class RecoveryTracker {
  private readonly recoveries = new Map<string, Recovery>()
  private readonly budgets = new Map<string, Budget>()
  private online = true
  private awake = true
  private noticeBatches = 0
  private readonly unconfirmed = new Set<string>()
  private readonly continued = new Map<ResumeReason, Set<string>>()

  constructor(
    private readonly deps: {
      drain: (id: string) => Promise<void>
      emit: (event: MolyEvent) => void
    }
  ) {}

  has(id: string): boolean {
    return this.recoveries.has(id)
  }
  keys(): IterableIterator<string> {
    return this.recoveries.keys()
  }

  begin(id: string, reason: ResumeReason, ready: boolean): void {
    this.clear(id)
    this.recoveries.set(id, { reason, ready, timer: null, announced: false })
  }

  clear(id: string): void {
    const recovery = this.recoveries.get(id)
    if (recovery?.timer) clearTimeout(recovery.timer)
    this.recoveries.delete(id)
    this.unconfirmed.delete(id)
    this.flushContinued()
  }

  clearAll(): void {
    for (const id of this.keys()) this.clear(id)
  }

  forget(id: string): void {
    this.clear(id)
    this.budgets.delete(id)
  }

  operatorPrompt(id: string): void {
    this.budgets.delete(id)
  }

  interrupted(id: string): void {
    this.unconfirmed.delete(id)
    this.flushContinued()
    const budget = this.budgets.get(id)
    if (!budget) return
    budget.attempts = attemptsAfterStability(
      budget.attempts,
      budget.dispatchedAt ?? budget.completedAt,
      Date.now()
    )
    budget.completedAt = null
    budget.dispatchedAt = null
  }

  dispatched(id: string): void {
    const budget = this.budgets.get(id)
    if (budget) budget.dispatchedAt = Date.now()
  }

  completed(id: string): void {
    const budget = this.budgets.get(id)
    if (budget && this.has(id)) {
      budget.attempts = attemptsAfterStability(budget.attempts, budget.dispatchedAt, Date.now())
      budget.dispatchedAt = null
      budget.completedAt = Date.now()
    }
  }

  setAvailability(online: boolean, awake: boolean): 'suspended' | 'changed' | null {
    if (this.online === online && this.awake === awake) return null
    const suspended = this.awake && !awake
    this.online = online
    this.awake = awake
    if (online && awake) {
      for (const recovery of this.recoveries.values()) {
        if (recovery.reason !== 'connection') continue
        if (recovery.timer) clearTimeout(recovery.timer)
        recovery.timer = null
        recovery.ready = true
      }
    }
    return suspended ? 'suspended' : 'changed'
  }

  markOffline(): void {
    this.online = false
  }

  continuationReady(id: string, waiting: boolean, exhausted: boolean): boolean {
    return (
      !waiting &&
      !exhausted &&
      this.online &&
      this.awake &&
      this.recoveries.get(id)?.ready !== false
    )
  }

  retryInterrupted(
    id: string,
    queue: (retry: boolean, waiting: boolean) => void,
    connection: boolean
  ): boolean {
    const budget = this.budgets.get(id) ?? { attempts: 0, completedAt: null, dispatchedAt: null }
    this.budgets.set(id, budget)
    const delay = retryDelay(budget.attempts, connection)
    if (delay === null) {
      queue(false, false)
      return false
    }
    const recovery = this.recoveries.get(id) ?? {
      reason: 'process',
      ready: false,
      timer: null,
      announced: false
    }
    if (connection && recovery.reason !== 'connection') {
      recovery.reason = 'connection'
      recovery.announced = false
    }
    if (recovery.timer) clearTimeout(recovery.timer)
    recovery.timer = null
    recovery.ready = !this.online
    if (this.online) budget.attempts++
    queue(true, waitsForConnection(budget.attempts, connection))
    this.recoveries.set(id, recovery)
    if (this.online)
      recovery.timer = setTimeout(() => {
        recovery.timer = null
        recovery.ready = true
        void this.drainRecoveryWave([...this.keys()])
      }, delay)
    return true
  }

  async drainRecoveryWave(ids: string[]): Promise<void> {
    this.noticeBatches++
    try {
      await Promise.allSettled(ids.map((id) => this.deps.drain(id)))
    } finally {
      this.noticeBatches--
      this.flushContinued()
    }
  }

  announce(id: string, origin: TurnOrigin | undefined): void {
    const recovery = this.recoveries.get(id)
    if (!recovery || origin !== 'continue' || recovery.announced) return
    if (recovery.reason === 'connection') {
      this.unconfirmed.add(id)
      return
    }
    recovery.announced = true
    this.announceContinued(recovery.reason, id)
  }

  confirmed(id: string): boolean {
    if (!this.unconfirmed.delete(id)) return false
    const recovery = this.recoveries.get(id)
    if (recovery && !recovery.announced) {
      recovery.announced = true
      this.announceContinued(recovery.reason, id)
      return true
    }
    this.flushContinued()
    return false
  }

  private announceContinued(reason: ResumeReason, id: string): void {
    const ids = this.continued.get(reason) ?? new Set<string>()
    ids.add(id)
    this.continued.set(reason, ids)
    this.flushContinued()
  }

  private flushContinued(): void {
    if (this.noticeBatches > 0) return
    for (const [reason, ids] of this.continued) {
      if (reason === 'connection' && this.unconfirmed.size > 0) continue
      this.deps.emit({ type: 'sessions-continued', reason, sessionIds: [...ids] })
      this.continued.delete(reason)
    }
  }
}
