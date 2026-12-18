import { describe, expect, it } from 'vitest'
import {
  admit,
  autoCeiling,
  coreShare,
  testPlaces,
  type Machine
} from '../../src/shared/core-budget'

const GIB = 1024 ** 3
const small: Machine = { cores: 4, totalMemory: 8 * GIB }
const mid: Machine = { cores: 10, totalMemory: 32 * GIB }
const large: Machine = { cores: 24, totalMemory: 64 * GIB }
const idle = { load: 0, busyCores: 0, memoryUsedPct: 40 }

describe('test places and workers', () => {
  it.each([
    [1, 1, 1],
    [2, 1, 1],
    [4, 1, 3],
    [8, 2, 3],
    [10, 3, 3],
    [14, 4, 3]
  ])('on %i cores gives %i places and %i workers', (cores, places, workers) => {
    expect(testPlaces(cores)).toBe(places)
    expect(coreShare('testRound', cores)).toBe(workers)
  })

  it('keeps builder and batch shares', () => {
    expect([small, mid, large].map((m) => coreShare('batchRun', m.cores))).toEqual([1, 2, 6])
    expect([small, mid, large].map((m) => coreShare('task', m.cores))).toEqual([1, 1, 1])
    expect(coreShare('batchRun', 2)).toBe(1)
  })
})

describe('admit', () => {
  it.each(['batchRun', 'task'] as const)('admits %s by measured CPU', (kind) => {
    expect(admit(kind, mid, { ...idle, load: 30 }, 0, 0, 0)).toBe('admit')
    expect(admit(kind, mid, { ...idle, busyCores: 10 }, 0, 0, 0)).toBe('load')
    expect(admit(kind, mid, idle, 10, 0, 0)).toBe('load')
  })

  it.each([1, 2, 4, 8, 10, 14])('admits task tests by places alone on %i cores', (cores) => {
    const machine = { ...mid, cores }
    for (const load of [0, 30]) {
      const reading = { ...idle, load, busyCores: load }
      expect(admit('testRound', machine, reading, 30, testPlaces(cores) - 1, 0)).toBe('admit')
      expect(admit('testRound', machine, reading, 0, testPlaces(cores), 0)).toBe('load')
    }
  })

  it('holds task tests behind a running full run', () => {
    expect(admit('testRound', mid, idle, 0, 0, 1)).toBe('load')
  })

  it.each(['testRound', 'batchRun', 'task'] as const)('holds %s at full memory first', (kind) => {
    expect(admit(kind, mid, { ...idle, memoryUsedPct: 95 }, 0, 0, 0)).toBe('memory')
    expect(admit(kind, mid, { ...idle, memoryUsedPct: 94.9 }, 0, 0, 0)).toBe('admit')
    expect(admit(kind, mid, { ...idle, memoryUsedPct: null }, 0, 0, 0)).toBe('admit')
  })
})

describe('auto ceiling', () => {
  it.each([
    [10, 9],
    [8, 7],
    [14, 12],
    [1, 1]
  ])(
    'uses 90%% of %i cores, at least one, giving %i tasks regardless of memory',
    (cores, ceiling) => {
      for (const memoryGB of [1, 8, 24, 64, 256])
        expect(autoCeiling({ cores, totalMemory: memoryGB * GIB })).toBe(ceiling)
    }
  )
})
