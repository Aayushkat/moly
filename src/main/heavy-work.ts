import {
  admit,
  coreShare,
  startAuto,
  stepAuto,
  type AutoState,
  type Admission,
  type HeavyKind,
  type Machine,
  type MachineHold,
  type Reading
} from '../shared/core-budget'
import type { MachineReads } from './machine-probe'

// About how long the one-minute load average takes to show a job that just started.
export const LOAD_LAG_MS = 60_000

type Entry = { admitted: true; release: () => void } | { admitted: false; hold: MachineHold }

interface Reservation {
  share: number
  until: number
}

interface Waiter {
  kind: HeavyKind
  retry: () => void
}

// Admits heavy jobs against the core budget. Each admitted job reserves its share for about a
// minute, until the load average shows it; a job that ends sooner releases it then.
export class HeavyWork {
  private readonly reservations = new Set<Reservation>()
  private readonly waiting = new Map<string, Waiter>()
  private auto: AutoState

  constructor(
    private readonly machine: Machine,
    private readonly reads: MachineReads,
    private readonly ceilingChanged: (ceiling: number) => void
  ) {
    this.auto = startAuto(machine)
  }

  // The tasks Auto allows on this Mac now: from its cores and memory, lowered while it stays overloaded.
  autoCeiling(): number {
    return this.auto.ceiling
  }

  async enter(kind: HeavyKind): Promise<Entry> {
    const memoryUsedPct = await this.reads.memoryUsedPct()
    const verdict = this.verdict(kind, { load: this.reads.load(), memoryUsedPct })
    if (verdict !== 'admit') return { admitted: false, hold: verdict }
    const reservation = {
      share: this.share(kind),
      until: Date.now() + LOAD_LAG_MS
    }
    this.reservations.add(reservation)
    return { admitted: true, release: () => this.reservations.delete(reservation) }
  }

  // The workers a job of `kind` may use, before it asks to be admitted.
  share(kind: HeavyKind): number {
    return coreShare(kind, this.machine.cores)
  }

  // Runs `retry` once, at the first sample with room for a job of `kind`; a later wait under the
  // same key replaces it. The returned function drops the wait.
  whenRoom(key: string, kind: HeavyKind, retry: () => void): () => void {
    const waiter = { kind, retry }
    this.waiting.set(key, waiter)
    return () => {
      if (this.waiting.get(key) === waiter) this.waiting.delete(key)
    }
  }

  sampled(reading: Reading): void {
    const before = this.auto.ceiling
    this.auto = stepAuto(this.auto, this.machine, reading.load)
    if (this.auto.ceiling !== before) this.ceilingChanged(this.auto.ceiling)
    for (const [key, { kind, retry }] of this.waiting)
      if (this.verdict(kind, reading) === 'admit') {
        this.waiting.delete(key)
        retry()
      }
  }

  private verdict(kind: HeavyKind, reading: Reading): Admission {
    const now = Date.now()
    let reserved = 0
    for (const reservation of this.reservations)
      if (reservation.until <= now) this.reservations.delete(reservation)
      else reserved += reservation.share
    return admit(kind, this.machine, reading, reserved)
  }
}
