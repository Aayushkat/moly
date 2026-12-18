import {
  admit,
  coreShare,
  autoCeiling,
  type Admission,
  type HeavyKind,
  type Machine,
  type MachineHold,
  type Reading
} from '../shared/core-budget'
import { MACHINE_SAMPLE_MS, type MachineReads } from './machine-probe'

// Allow three CPU samples for a newly started job to show its work.
export const CPU_LAG_MS = 3 * MACHINE_SAMPLE_MS

type Entry = { admitted: true; release: () => void } | { admitted: false; hold: MachineHold }

interface Reservation {
  share: number
  until: number
}

interface Waiter {
  kind: HeavyKind
  retry: () => void
  refused?: (hold: MachineHold) => void
}

// Admits heavy jobs against the core budget. Each admitted job reserves its share for
// three samples, until CPU usage shows it; a job that ends sooner releases it then.
export class HeavyWork {
  private readonly reservations = new Set<Reservation>()
  private readonly waiting = new Map<string, Waiter>()
  private runningTests = 0
  private runningFullRuns = 0

  constructor(
    private readonly machine: Machine,
    private readonly reads: MachineReads
  ) {}

  autoCeiling(): number {
    return autoCeiling(this.machine)
  }

  async enter(kind: HeavyKind): Promise<Entry> {
    const memoryUsedPct = await this.reads.memoryUsedPct()
    const verdict = this.verdict(kind, {
      load: this.reads.load(),
      busyCores: this.reads.busyCores(),
      memoryUsedPct
    })
    if (verdict !== 'admit') return { admitted: false, hold: verdict }
    const reservation = {
      share: this.share(kind),
      until: Date.now() + CPU_LAG_MS
    }
    this.reservations.add(reservation)
    if (kind === 'testRound') this.runningTests++
    if (kind === 'batchRun') this.runningFullRuns++
    let released = false
    return {
      admitted: true,
      release: () => {
        if (released) return
        released = true
        this.reservations.delete(reservation)
        if (kind === 'testRound') this.runningTests--
        if (kind === 'batchRun') this.runningFullRuns--
      }
    }
  }

  // The workers a job of `kind` may use, before it asks to be admitted.
  share(kind: HeavyKind): number {
    return coreShare(kind, this.machine.cores)
  }

  // Runs `retry` once, at the first sample with room for a job of `kind`; a later wait under the
  // same key replaces it. `refused` hears what each earlier sample lacked. The returned function
  // drops the wait.
  whenRoom(
    key: string,
    kind: HeavyKind,
    retry: () => void,
    refused?: (hold: MachineHold) => void
  ): () => void {
    const waiter = { kind, retry, refused }
    this.waiting.set(key, waiter)
    return () => {
      if (this.waiting.get(key) === waiter) this.waiting.delete(key)
    }
  }

  sampled(reading: Reading): void {
    for (const [key, { kind, retry, refused }] of this.waiting) {
      const verdict = this.verdict(kind, reading)
      if (verdict === 'admit') {
        this.waiting.delete(key)
        retry()
      } else refused?.(verdict)
    }
  }

  private verdict(kind: HeavyKind, reading: Reading): Admission {
    const now = Date.now()
    let reserved = 0
    for (const reservation of this.reservations)
      if (reservation.until <= now) this.reservations.delete(reservation)
      else reserved += reservation.share
    return admit(kind, this.machine, reading, reserved, this.runningTests, this.runningFullRuns)
  }
}
