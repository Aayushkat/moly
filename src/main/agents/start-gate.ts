import os from 'node:os'
import { runFile } from '../process/spawn'
import { platform } from '../platform'
import { t } from '../../renderer/src/strings/t'
import { memoryFull } from '../../shared/core-budget'

export const MEMORY_RECHECK_MS = 30_000

export type GateVerdict = { ok: true } | { ok: false; reason: string }

export function parseVmStat(out: string): number | null {
  const size = Number(/page size of (\d+) bytes/.exec(out)?.[1])
  const pages = ['free', 'inactive', 'speculative', 'purgeable'].map((name) =>
    Number(new RegExp(`^Pages ${name}:\\s+(\\d+)\\.\\s*$`, 'm').exec(out)?.[1])
  )
  return size > 0 && pages.every(Number.isFinite) ? pages.reduce((a, b) => a + b, 0) * size : null
}

export interface MemorySnapshot {
  total: number
  available: number
}

export function usedPctOf(memory: MemorySnapshot): number {
  return ((memory.total - memory.available) / memory.total) * 100
}

/** Null unless the figures describe a real machine. */
export function snapshotOf(total: number, available: number): MemorySnapshot | null {
  return Number.isFinite(total) &&
    Number.isFinite(available) &&
    total > 0 &&
    available >= 0 &&
    available <= total
    ? { total, available }
    : null
}

export function memorySnapshot(totalText: string, vmStat: string): MemorySnapshot | null {
  const available = parseVmStat(vmStat)
  return available === null ? null : snapshotOf(Number(totalText.trim()), available)
}

export type MemorySample = () => Promise<MemorySnapshot | null>

// Total memory never changes while the app runs, so it is read once.
export function macMemorySample(): MemorySample {
  let totalText: string | null = null
  return async () => {
    try {
      const [total, vmStat] = await Promise.all([
        totalText ??
          runFile('/usr/sbin/sysctl', ['-n', 'hw.memsize'], { timeout: 5000 }).then(
            (r) => r.stdout
          ),
        runFile('/usr/bin/vm_stat', [], { timeout: 5000 })
      ])
      const snapshot = memorySnapshot(total, vmStat.stdout)
      if (snapshot) totalText = total
      return snapshot
    } catch {
      return null
    }
  }
}

// On Windows freemem() is the system's available physical memory, standby cache included: the
// figure vm_stat parsing reconstructs on macOS.
export function osMemorySample(read: { totalmem(): number; freemem(): number }): MemorySample {
  return () => Promise.resolve(snapshotOf(read.totalmem(), read.freemem()))
}

// Concurrent callers join one sample.
export class MemoryProbe {
  private reading: Promise<MemorySnapshot | null> | null = null

  constructor(private readonly sample: MemorySample) {}

  private read(): Promise<MemorySnapshot | null> {
    const override = process.env['MOLY_MEMORY_USED_PCT']
    if (override)
      return Promise.resolve({
        total: 100 * 1024 ** 3,
        available: (100 - Number(override)) * 1024 ** 3
      })
    this.reading ??= this.sample().finally(() => {
      this.reading = null
    })
    return this.reading
  }

  async usedPct(): Promise<number | null> {
    const memory = await this.read()
    return memory ? usedPctOf(memory) : null
  }
}

export const memoryProbe = new MemoryProbe(
  platform === 'windows' ? osMemorySample(os) : macMemorySample()
)

export function memoryVerdict(usedPct: number | null): GateVerdict {
  return usedPct !== null && memoryFull(usedPct)
    ? { ok: false, reason: t('startGate.memoryFull', { pct: Math.floor(usedPct) }) }
    : { ok: true }
}
