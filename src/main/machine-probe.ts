import os from 'node:os'
import type { Machine, Reading } from '../shared/core-budget'

export const MACHINE_SAMPLE_MS = 5000

export interface MachineReads {
  load: () => number
  busyCores: () => number
  memoryUsedPct: () => Promise<number | null>
}

export interface MachineProbeDeps extends MachineReads {
  sampled: (reading: Reading) => void
}

export function readMachine(): Machine {
  return { cores: os.availableParallelism(), totalMemory: os.totalmem() }
}

// End-to-end runs pin the load, so the app under test is never held by the machine running them.
function pinnedLoad(): number | null {
  const override = process.env['MOLY_LOAD']
  return override ? Number(override) : null
}

export function osLoad(): number {
  return pinnedLoad() ?? os.loadavg()[0] ?? 0
}

interface CpuTimes {
  idle: number
  total: number
}

function cpuTimes(cpus: os.CpuInfo[]): CpuTimes {
  let idle = 0
  let total = 0
  for (const { times } of cpus) {
    idle += times.idle
    total += times.user + times.nice + times.sys + times.idle + times.irq
  }
  return { idle, total }
}

/** Cores kept busy between two readings; null when no time passed between them. */
export function busyCores(previous: CpuTimes, next: CpuTimes, cores: number): number | null {
  const total = next.total - previous.total
  if (total <= 0) return null
  const busy = cores * (1 - (next.idle - previous.idle) / total)
  return Math.min(cores, Math.max(0, busy))
}

const CPU_READ_MS = 1000

// Measures busy cores since the previous reading on every platform.
// The probe and heavy work both read it; a read within a second of the last returns the same value.
export function cpuLoad(read: () => os.CpuInfo[], now: () => number): () => number {
  let previous: { at: number; times: CpuTimes } | null = null
  let last = 0
  return () => {
    const pinned = pinnedLoad()
    if (pinned !== null) return pinned
    const at = now()
    if (previous && at - previous.at < CPU_READ_MS) return last
    const cpus = read()
    const times = cpuTimes(cpus)
    if (previous) last = busyCores(previous.times, times, cpus.length) ?? last
    else last = cpus.length
    previous = { at, times }
    return last
  }
}

export class MachineProbe {
  private latest: Reading | null = null
  private timer: NodeJS.Timeout | null = null
  private sampling = false

  constructor(private readonly deps: MachineProbeDeps) {}

  // null until the first sample lands, so a machine not yet read never looks idle.
  reading(): Reading | null {
    return this.latest
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.sample(), MACHINE_SAMPLE_MS)
    this.timer.unref()
    void this.sample()
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private async sample(): Promise<void> {
    if (this.sampling) return
    this.sampling = true
    try {
      const memoryUsedPct = await this.deps.memoryUsedPct()
      if (!this.timer) return
      this.latest = {
        load: this.deps.load(),
        busyCores: this.deps.busyCores(),
        memoryUsedPct
      }
      this.deps.sampled(this.latest)
    } finally {
      this.sampling = false
    }
  }
}
