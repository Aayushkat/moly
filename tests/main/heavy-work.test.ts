import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HeavyWork } from '../../src/main/heavy-work'
import { coreShare, type Machine, type Reading } from '../../src/shared/core-budget'

const GIB = 1024 ** 3
const small: Machine = { cores: 4, totalMemory: 8 * GIB }
const mid: Machine = { cores: 10, totalMemory: 32 * GIB }
const large: Machine = { cores: 24, totalMemory: 64 * GIB }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function gate(machine: Machine, reads: Reading): HeavyWork {
  return new HeavyWork(machine, {
    load: () => reads.load,
    busyCores: () => reads.busyCores,
    memoryUsedPct: async () => reads.memoryUsedPct
  })
}

it.each([small, mid, large])(
  'admits batch runs until their shares fill the cores, then holds for load: %o',
  async (machine) => {
    const heavy = gate(machine, { load: 0, busyCores: 0, memoryUsedPct: 50 })
    const fits = Math.floor(machine.cores / coreShare('batchRun', machine.cores))
    for (let i = 0; i < fits; i++)
      expect(await heavy.enter('batchRun')).toMatchObject({ admitted: true })
    expect(await heavy.enter('batchRun')).toEqual({ admitted: false, hold: 'load' })
  }
)

it('holds a task while busy CPU already fills the cores, and while memory is full', async () => {
  expect(await gate(mid, { load: 10, busyCores: 10, memoryUsedPct: 50 }).enter('task')).toEqual({
    admitted: false,
    hold: 'load'
  })
  expect(await gate(mid, { load: 0, busyCores: 0, memoryUsedPct: 97 }).enter('task')).toEqual({
    admitted: false,
    hold: 'memory'
  })
})

it('frees a share when its job ends, or once the CPU reading has caught up with it', async () => {
  const heavy = gate(small, { load: 3, busyCores: 3, memoryUsedPct: null })
  const first = await heavy.enter('task')
  expect(await heavy.enter('task')).toMatchObject({ admitted: false })
  if (first.admitted) first.release()
  const second = await heavy.enter('task')
  expect(second).toMatchObject({ admitted: true })
  vi.advanceTimersByTime(14_999)
  expect(await heavy.enter('task')).toMatchObject({ admitted: false })
  vi.advanceTimersByTime(1)
  expect(await heavy.enter('task')).toMatchObject({ admitted: true })
})

it('retries each waiting start once, at the first sample with room for its kind', () => {
  const heavy = gate(mid, { load: 0, busyCores: 0, memoryUsedPct: 50 })
  const task = vi.fn()
  const run = vi.fn()
  heavy.whenRoom('p', 'task', task)
  heavy.whenRoom('q', 'batchRun', run)
  heavy.sampled({ load: 10, busyCores: 10, memoryUsedPct: 50 })
  heavy.sampled({ load: 0, busyCores: 0, memoryUsedPct: 96 })
  expect(task).not.toHaveBeenCalled()
  // Room for one more core, not for the run's share.
  heavy.sampled({ load: 9, busyCores: 9, memoryUsedPct: 50 })
  heavy.sampled({ load: 9, busyCores: 9, memoryUsedPct: 50 })
  expect(task).toHaveBeenCalledTimes(1)
  expect(run).not.toHaveBeenCalled()
  heavy.sampled({ load: 4, busyCores: 4, memoryUsedPct: 50 })
  expect(run).toHaveBeenCalledTimes(1)
})

it('drops a wait, and leaves a newer wait under the same key alone', () => {
  const heavy = gate(mid, { load: 0, busyCores: 0, memoryUsedPct: 50 })
  const first = vi.fn()
  const second = vi.fn()
  const dropFirst = heavy.whenRoom('p', 'task', first)
  heavy.whenRoom('p', 'task', second)
  dropFirst()
  heavy.sampled({ load: 0, busyCores: 0, memoryUsedPct: 50 })
  expect(first).not.toHaveBeenCalled()
  expect(second).toHaveBeenCalledTimes(1)
  const dropOther = heavy.whenRoom('q', 'task', first)
  dropOther()
  heavy.sampled({ load: 0, busyCores: 0, memoryUsedPct: 50 })
  expect(first).not.toHaveBeenCalled()
})

it.each([
  [small, 3],
  [mid, 3],
  [large, 3],
  [{ cores: 2, totalMemory: 8 * GIB }, 1]
])('gives a test round three workers within its budget: %o', (machine, workers) => {
  expect(gate(machine, { load: 0, busyCores: 0, memoryUsedPct: 0 }).share('testRound')).toBe(
    workers
  )
})

it('keeps Auto at nine on ten cores through sustained high load and full memory', () => {
  const heavy = gate(mid, { load: 30, busyCores: 10, memoryUsedPct: 99 })
  expect(heavy.autoCeiling()).toBe(9)
  for (let i = 0; i < 200; i++) {
    heavy.sampled({ load: 30, busyCores: 10, memoryUsedPct: 99 })
    expect(heavy.autoCeiling()).toBe(9)
  }
})

it.each(['batchRun', 'task'] as const)(
  'admits %s and retries it by CPU even while load average stays high',
  async (kind) => {
    const reads = { load: 30, busyCores: 10, memoryUsedPct: 50 }
    const heavy = gate(mid, reads)
    expect(await heavy.enter(kind)).toEqual({ admitted: false, hold: 'load' })
    const retry = vi.fn()
    heavy.whenRoom('job', kind, retry)
    heavy.sampled(reads)
    expect(retry).not.toHaveBeenCalled()
    reads.busyCores = 0
    heavy.sampled(reads)
    expect(retry).toHaveBeenCalledOnce()
    expect(await heavy.enter(kind)).toMatchObject({ admitted: true })
  }
)

it.each([2, 8, 10])(
  'keeps the places on %i cores through CPU lag and releases only once',
  async (cores) => {
    const reads = { load: 30, busyCores: cores, memoryUsedPct: 50 }
    const heavy = gate({ ...mid, cores }, reads)
    const places = cores === 10 ? 3 : cores === 8 ? 2 : 1
    const entries = await Promise.all(
      Array.from({ length: places }, () => heavy.enter('testRound'))
    )
    expect(entries.every((entry) => entry.admitted)).toBe(true)
    vi.advanceTimersByTime(30_000)
    for (const busyCores of [0, cores]) {
      reads.busyCores = busyCores
      expect(await heavy.enter('testRound')).toEqual({ admitted: false, hold: 'load' })
    }
    const first = entries[0]
    if (!first.admitted) throw new Error('Expected admission')
    first.release()
    expect(await heavy.enter('testRound')).toMatchObject({ admitted: true })
    first.release()
    expect(await heavy.enter('testRound')).toEqual({ admitted: false, hold: 'load' })
  }
)

it('holds task tests for a full run until it releases, even after CPU lag', async () => {
  const heavy = gate(mid, { load: 0, busyCores: 0, memoryUsedPct: 50 })
  const full = await heavy.enter('batchRun')
  if (!full.admitted) throw new Error('Expected full run')
  vi.advanceTimersByTime(30_000)
  expect(await heavy.enter('testRound')).toEqual({ admitted: false, hold: 'load' })
  full.release()
  expect(await heavy.enter('testRound')).toMatchObject({ admitted: true })
})

it('still holds task tests at full memory', async () => {
  expect(await gate(mid, { load: 0, busyCores: 0, memoryUsedPct: 95 }).enter('testRound')).toEqual({
    admitted: false,
    hold: 'memory'
  })
})

it('tells a waiter what each sample that does not admit lacks', async () => {
  const heavy = gate(mid, { load: 0, busyCores: 0, memoryUsedPct: 0 })
  const entry = await heavy.enter('batchRun')
  const lacks: string[] = []
  heavy.whenRoom(
    'a',
    'testRound',
    () => lacks.push('room'),
    (hold) => lacks.push(hold)
  )
  heavy.sampled({ load: 30, busyCores: 10, memoryUsedPct: 50 })
  heavy.sampled({ load: 0, busyCores: 0, memoryUsedPct: 99 })
  if (entry.admitted) entry.release()
  heavy.sampled({ load: 0, busyCores: 0, memoryUsedPct: 0 })
  expect(lacks).toEqual(['load', 'memory', 'room'])
})

it('wakes waiting tests but admits only the available places on a busy sample', async () => {
  const reads = { load: 30, busyCores: 10, memoryUsedPct: 50 }
  const heavy = gate(mid, reads)
  const attempts: ReturnType<HeavyWork['enter']>[] = []
  heavy.whenRoom('a', 'testRound', () => attempts.push(heavy.enter('testRound')))
  for (const key of ['b', 'c', 'd'])
    heavy.whenRoom(key, 'testRound', () => attempts.push(heavy.enter('testRound')))
  heavy.sampled(reads)
  expect(attempts).toHaveLength(4)
  expect((await Promise.all(attempts)).map((entry) => entry.admitted)).toEqual([
    true,
    true,
    true,
    false
  ])
})
