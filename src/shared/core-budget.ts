const MEMORY_FULL_PCT = 95

export function memoryFull(usedPct: number): boolean {
  return usedPct >= MEMORY_FULL_PCT
}

export type HeavyKind = 'testRound' | 'batchRun' | 'task'
export type Admission = 'admit' | 'load' | 'memory'
export type MachineHold = Exclude<Admission, 'admit'>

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
  memoryUsedPct: number | null
}

const GIB = 1024 ** 3
const TASK_MEMORY_BYTES = 2 * GIB
const TASK_MEMORY_SHARE = 0.5
const TASK_CORE_SHARE = 0.6
const CALM_LOAD_SHARE = 0.75
const OVER_SAMPLES_TO_STEP_DOWN = 3
const SAMPLES_TO_SETTLE = 12
const CALM_SAMPLES_TO_STEP_UP = 6

// Cores a heavy job holds while it runs; also the worker count handed to a runner that takes one.
export function coreShare(kind: HeavyKind, cores: number): number {
  if (kind === 'task') return 1
  return Math.max(1, Math.floor(cores / (kind === 'testRound' ? 2 : 4)))
}

// Load average lags real load by about a minute on macOS, so `reserved` must hold the shares of
// everything admitted within that window; it adds to the load instead of replacing it.
export function admit(
  kind: HeavyKind,
  machine: Machine,
  reading: Reading,
  reserved: number
): Admission {
  if (reading.memoryUsedPct !== null && memoryFull(reading.memoryUsedPct)) return 'memory'
  return reading.load + reserved + coreShare(kind, machine.cores) <= machine.cores
    ? 'admit'
    : 'load'
}

export function autoCeiling(machine: Machine): number {
  const byCores = Math.floor(machine.cores * TASK_CORE_SHARE)
  const byMemory = Math.floor((machine.totalMemory * TASK_MEMORY_SHARE) / TASK_MEMORY_BYTES)
  return Math.max(1, Math.min(byCores, byMemory))
}

export interface AutoState {
  ceiling: number
  over: number
  calm: number
  settling: number
}

export function startAuto(machine: Machine): AutoState {
  return { ceiling: autoCeiling(machine), over: 0, calm: 0, settling: 0 }
}

// Steps the ceiling down by one while load stays over the cores, and back up by one once it has
// stayed calm. After a step down the load average needs a window to show its effect, so nothing
// counts as over until it has settled.
export function stepAuto(state: AutoState, machine: Machine, load: number): AutoState {
  const settling = Math.max(0, state.settling - 1)
  const over = load > machine.cores && settling === 0 ? state.over + 1 : 0
  const calm = load <= machine.cores * CALM_LOAD_SHARE ? state.calm + 1 : 0
  if (over >= OVER_SAMPLES_TO_STEP_DOWN)
    return {
      ceiling: Math.max(1, state.ceiling - 1),
      over: 0,
      calm: 0,
      settling: SAMPLES_TO_SETTLE
    }
  if (calm >= CALM_SAMPLES_TO_STEP_UP)
    return {
      ceiling: Math.min(autoCeiling(machine), state.ceiling + 1),
      over: 0,
      calm: 0,
      settling
    }
  return { ceiling: state.ceiling, over, calm, settling }
}
