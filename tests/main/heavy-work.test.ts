import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HeavyWork, LOAD_LAG_MS } from '../../src/main/heavy-work'
import { coreShare, type Machine } from '../../src/shared/core-budget'

const GIB = 1024 ** 3
const small: Machine = { cores: 4, totalMemory: 8 * GIB }
const mid: Machine = { cores: 10, totalMemory: 32 * GIB }
const large: Machine = { cores: 24, totalMemory: 64 * GIB }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function gate(machine: Machine, reads: { load: number; memoryUsedPct: number | null }): HeavyWork {
  return new HeavyWork(
    machine,
    { load: () => reads.load, memoryUsedPct: async () => reads.memoryUsedPct },
    () => {}
  )
}

it.each([small, mid, large])(
  'admits batch runs until their shares fill the cores, then holds for load: %o',
  async (machine) => {
    const heavy = gate(machine, { load: 0, memoryUsedPct: 50 })
    const fits = Math.floor(machine.cores / coreShare('batchRun', machine.cores))
    for (let i = 0; i < fits; i++)
      expect(await heavy.enter('batchRun')).toMatchObject({ admitted: true })
    expect(await heavy.enter('batchRun')).toEqual({ admitted: false, hold: 'load' })
  }
)

it('holds a task while the load already fills the cores, and while memory is full', async () => {
  expect(await gate(mid, { load: 10, memoryUsedPct: 50 }).enter('task')).toEqual({
    admitted: false,
    hold: 'load'
  })
  expect(await gate(mid, { load: 0, memoryUsedPct: 97 }).enter('task')).toEqual({
    admitted: false,
    hold: 'memory'
  })
})

it('frees a share when its job ends, or once the load average has caught up with it', async () => {
  const heavy = gate(small, { load: 3, memoryUsedPct: null })
  const first = await heavy.enter('task')
  expect(await heavy.enter('task')).toMatchObject({ admitted: false })
  if (first.admitted) first.release()
  const second = await heavy.enter('task')
  expect(second).toMatchObject({ admitted: true })
  vi.advanceTimersByTime(LOAD_LAG_MS)
  expect(await heavy.enter('task')).toMatchObject({ admitted: true })
})

it('retries each waiting start once, at the first sample with room for its kind', () => {
  const heavy = gate(mid, { load: 0, memoryUsedPct: 50 })
  const task = vi.fn()
  const run = vi.fn()
  heavy.whenRoom('p', 'task', task)
  heavy.whenRoom('q', 'batchRun', run)
  heavy.sampled({ load: 10, memoryUsedPct: 50 })
  heavy.sampled({ load: 0, memoryUsedPct: 96 })
  expect(task).not.toHaveBeenCalled()
  // Room for one more core, not for the run's share.
  heavy.sampled({ load: 9, memoryUsedPct: 50 })
  heavy.sampled({ load: 9, memoryUsedPct: 50 })
  expect(task).toHaveBeenCalledTimes(1)
  expect(run).not.toHaveBeenCalled()
  heavy.sampled({ load: 4, memoryUsedPct: 50 })
  expect(run).toHaveBeenCalledTimes(1)
})

it('drops a wait, and leaves a newer wait under the same key alone', () => {
  const heavy = gate(mid, { load: 0, memoryUsedPct: 50 })
  const first = vi.fn()
  const second = vi.fn()
  const dropFirst = heavy.whenRoom('p', 'task', first)
  heavy.whenRoom('p', 'task', second)
  dropFirst()
  heavy.sampled({ load: 0, memoryUsedPct: 50 })
  expect(first).not.toHaveBeenCalled()
  expect(second).toHaveBeenCalledTimes(1)
  const dropOther = heavy.whenRoom('q', 'task', first)
  dropOther()
  heavy.sampled({ load: 0, memoryUsedPct: 50 })
  expect(first).not.toHaveBeenCalled()
})

it.each([
  [small, 2],
  [mid, 5],
  [large, 12]
])('gives a test round half the cores as its workers: %o', (machine, workers) => {
  expect(gate(machine, { load: 0, memoryUsedPct: 0 }).share('testRound')).toBe(workers)
})

it('starts Auto at the ceiling for the machine and lowers it while the load stays over the cores', () => {
  const changes: number[] = []
  const heavy = new HeavyWork(mid, { load: () => 0, memoryUsedPct: async () => 50 }, (ceiling) =>
    changes.push(ceiling)
  )
  expect(heavy.autoCeiling()).toBe(6)
  for (let i = 0; i < 3; i++) heavy.sampled({ load: 30, memoryUsedPct: 50 })
  expect(heavy.autoCeiling()).toBe(5)
  expect(changes).toEqual([5])
})

it('raises Auto back one step once the load stays calm, and is silent while it does not change', () => {
  const changes: number[] = []
  const heavy = new HeavyWork(mid, { load: () => 0, memoryUsedPct: async () => 50 }, (ceiling) =>
    changes.push(ceiling)
  )
  for (let i = 0; i < 20; i++) heavy.sampled({ load: 1, memoryUsedPct: 50 })
  expect(changes).toEqual([])
  for (let i = 0; i < 3; i++) heavy.sampled({ load: 30, memoryUsedPct: 50 })
  for (let i = 0; i < 12 + 6; i++) heavy.sampled({ load: 1, memoryUsedPct: 50 })
  expect(changes).toEqual([5, 6])
})
