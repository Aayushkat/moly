const MEMORY_FULL_PCT = 95

export function memoryFull(usedPct: number): boolean {
  return usedPct >= MEMORY_FULL_PCT
}

export type HeavyKind = 'testRound' | 'batchRun' | 'task'
export const MACHINE_HOLDS = ['load', 'memory'] as const
export type MachineHold = (typeof MACHINE_HOLDS)[number]
export type Admission = 'admit' | MachineHold

export interface Machine {
  cores: number
  totalMemory: number
}

export interface MachineStatus {
  cores: number
  memoryGB: number
  busyPct: number
  autoCeiling: number
}

export interface Reading {
  load: number
  busyCores: number
  memoryUsedPct: number | null
}

export function testPlaces(cores: number): number {
  return Math.max(1, Math.floor(testBudget(cores) / 3))
}

function testBudget(cores: number): number {
  return Math.max(1, Math.floor(cores * 0.9))
}

// Cores a heavy job holds while it runs; also the worker count handed to a runner that takes one.
export function coreShare(kind: HeavyKind, cores: number): number {
  if (kind === 'task') return 1
  if (kind === 'testRound') return Math.min(3, testBudget(cores))
  return Math.max(1, Math.floor(cores / 4))
}

// Recent starts reserve their shares until CPU samples can show their work.
export function admit(
  kind: HeavyKind,
  machine: Machine,
  reading: Reading,
  reserved: number,
  runningTests: number,
  runningFullRuns: number
): Admission {
  if (reading.memoryUsedPct !== null && memoryFull(reading.memoryUsedPct)) return 'memory'
  if (kind === 'testRound')
    return runningFullRuns > 0 || runningTests >= testPlaces(machine.cores) ? 'load' : 'admit'
  return reading.busyCores + reserved + coreShare(kind, machine.cores) <= machine.cores
    ? 'admit'
    : 'load'
}

export function autoCeiling(machine: Machine): number {
  return Math.max(1, Math.floor(machine.cores * 0.9))
}
