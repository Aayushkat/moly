import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CpuInfo } from 'node:os'
import { busyCores, cpuLoad, MACHINE_SAMPLE_MS, MachineProbe } from '../../src/main/machine-probe'
import type { Machine } from '../../src/shared/core-budget'

const GIB = 1024 ** 3
const small: Machine = { cores: 4, totalMemory: 8 * GIB }
const mid: Machine = { cores: 10, totalMemory: 32 * GIB }
const large: Machine = { cores: 24, totalMemory: 64 * GIB }

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

it.each([small, mid, large])(
  'reports the load and memory of a small, mid and large computer: %o',
  async (machine) => {
    const p = new MachineProbe({
      load: () => machine.cores / 2,
      busyCores: () => machine.cores / 4,
      memoryUsedPct: async () => 50,
      sampled: () => {}
    })
    expect(p.reading()).toBeNull()
    p.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(p.reading()).toEqual({
      load: machine.cores / 2,
      busyCores: machine.cores / 4,
      memoryUsedPct: 50
    })
    p.dispose()
  }
)

it('keeps sampling load and memory, and reports unknown memory as null', async () => {
  let load = 3
  let busy = 1
  const sampled = vi.fn()
  const p = new MachineProbe({
    load: () => load,
    busyCores: () => busy,
    memoryUsedPct: async () => null,
    sampled
  })
  p.start()
  await vi.advanceTimersByTimeAsync(0)
  load = 8
  busy = 2
  await vi.advanceTimersByTimeAsync(MACHINE_SAMPLE_MS)
  expect(p.reading()).toEqual({ load: 8, busyCores: 2, memoryUsedPct: null })
  expect(sampled).toHaveBeenLastCalledWith({ load: 8, busyCores: 2, memoryUsedPct: null })
  p.dispose()
})

it('does not start a second sample while one is still reading memory', async () => {
  let release: (pct: number) => void = () => {}
  const memoryUsedPct = vi.fn(() => new Promise<number>((resolve) => (release = resolve)))
  const p = new MachineProbe({
    load: () => 1,
    busyCores: () => 0,
    memoryUsedPct,
    sampled: () => {}
  })
  p.start()
  await vi.advanceTimersByTimeAsync(MACHINE_SAMPLE_MS * 3)
  expect(memoryUsedPct).toHaveBeenCalledTimes(1)
  release(40)
  await vi.advanceTimersByTimeAsync(0)
  expect(p.reading()?.memoryUsedPct).toBe(40)
  p.dispose()
})

it('stops sampling and leaves no timer after dispose', async () => {
  const load = vi.fn(() => 1)
  const p = new MachineProbe({
    load,
    busyCores: () => 0,
    memoryUsedPct: async () => 50,
    sampled: () => {}
  })
  p.start()
  await vi.advanceTimersByTimeAsync(0)
  p.dispose()
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(MACHINE_SAMPLE_MS * 3)
  expect(load).toHaveBeenCalledTimes(1)
})

it('counts the cores kept busy between two CPU readings', () => {
  expect(busyCores({ idle: 0, total: 0 }, { idle: 600, total: 800 }, 8)).toBe(2)
  expect(busyCores({ idle: 600, total: 800 }, { idle: 600, total: 800 }, 8)).toBeNull()
})

function cpus(idle: number, user: number): CpuInfo[] {
  const times = { user, nice: 0, sys: 0, idle, irq: 0 }
  return [
    { model: 'cpu', speed: 1, times },
    { model: 'cpu', speed: 1, times }
  ]
}

it('reads the busy cores from CPU times, at most once a second', () => {
  vi.stubEnv('MOLY_LOAD', undefined)
  let at = 0
  const read = vi.fn(() => cpus(0, 0))
  const load = cpuLoad(read, () => at)
  expect(load()).toBe(2)
  at = 5000
  read.mockReturnValue(cpus(100, 300))
  expect(load()).toBe(1.5)
  at = 5200
  expect(load()).toBe(1.5)
  expect(read).toHaveBeenCalledTimes(2)
  vi.stubEnv('MOLY_LOAD', '3')
  expect(load()).toBe(3)
})
