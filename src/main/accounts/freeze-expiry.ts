import { expiredFreezeIds, nextFreezeExpiry } from '../../shared/account-freeze'
import { MAX_TIMER_MS } from '../deadline'
import type { StateStore } from '../store'

export class FreezeExpiry {
  private timer?: ReturnType<typeof setTimeout>
  private scheduledFor: number | null = null
  private stopped = false

  constructor(private readonly d: { store: StateStore }) {}

  reconcile(): void {
    if (this.stopped) return
    const expired = expiredFreezeIds(this.d.store.get().aiAccounts, Date.now())
    if (expired.length)
      this.d.store.update((draft) => {
        for (const account of draft.aiAccounts)
          if (expired.includes(account.id)) delete account.freeze
      })
    const next = nextFreezeExpiry(this.d.store.get().aiAccounts, Date.now())
    if (next === this.scheduledFor) return
    clearTimeout(this.timer)
    this.scheduledFor = next
    if (next === null) return
    this.timer = setTimeout(
      () => {
        this.scheduledFor = null
        this.reconcile()
      },
      Math.min(next - Date.now(), MAX_TIMER_MS)
    )
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.timer)
  }
}
