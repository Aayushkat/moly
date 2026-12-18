import { describe, expect, it } from 'vitest'
import {
  admit,
  autoCeiling,
  coreShare,
  startAuto,
  stepAuto,
  type Machine
} from '../../src/shared/core-budget'

const GIB = 1024 ** 3
const small: Machine = { cores: 4, totalMemory: 8 * GIB }
const mid: Machine = { cores: 10, totalMemory: 32 * GIB }
const large: Machine = { cores: 24, totalMemory: 64 * GIB }
const idle = { load: 0, memoryUsedPct: 40 }

describe('shares and workers', () => {
  it('scales with the cores and never drops below one', () => {
    expect([small, mid, large].map((m) => coreShare('testRound', m.cores))).toEqual([2, 5, 12])
    expect([small, mid, large].map((m) => coreShare('batchRun', m.cores))).toEqual([1, 2, 6])
    expect([small, mid, large].map((m) => coreShare('task', m.cores))).toEqual([1, 1, 1])
    expect(coreShare('batchRun', 2)).toBe(1)
  })
})

describe('admit', () => {
  it('admits while the busy cores plus the share fit, on every machine', () => {
    for (const m of [small, mid, large]) {
      expect(admit('testRound', m, idle, 0)).toBe('admit')
      expect(admit('testRound', m, { load: m.cores, memoryUsedPct: 40 }, 0)).toBe('load')
    }
  })

  it('counts reserved shares while the load average still lags', () => {
    expect(admit('testRound', mid, idle, 5)).toBe('admit')
    expect(admit('testRound', mid, idle, 6)).toBe('load')
    expect(admit('testRound', mid, { load: 4, memoryUsedPct: 40 }, 2)).toBe('load')
    const burst = Array.from({ length: 4 }, () => 'testRound' as const)
    let reserved = 0
    const admitted = burst.filter((kind) => {
      const ok = admit(kind, mid, idle, reserved) === 'admit'
      if (ok) reserved += coreShare(kind, mid.cores)
      return ok
    })
    expect(admitted).toHaveLength(2)
  })

  it('waits for memory first', () => {
    expect(admit('task', large, { load: 0, memoryUsedPct: 95 }, 0)).toBe('memory')
    expect(admit('task', large, { load: 0, memoryUsedPct: null }, 0)).toBe('admit')
  })
})

describe('auto ceiling', () => {
  it('follows cores and memory', () => {
    expect([small, mid, large].map(autoCeiling)).toEqual([2, 6, 14])
    expect(autoCeiling({ cores: 24, totalMemory: 8 * GIB })).toBe(2)
    expect(autoCeiling({ cores: 1, totalMemory: 1 * GIB })).toBe(1)
  })

  it('steps down while load stays over budget, then back up when it drops', () => {
    let state = startAuto(mid)
    for (let i = 0; i < 2; i++) state = stepAuto(state, mid, 30)
    expect(state.ceiling).toBe(6)
    state = stepAuto(state, mid, 30)
    expect(state.ceiling).toBe(5)
    state = { ...state, settling: 0 }
    state = stepAuto(state, mid, 9)
    state = stepAuto(state, mid, 30)
    expect(state.over).toBe(1)
    for (let i = 0; i < 6; i++) state = stepAuto(state, mid, 2)
    expect(state.ceiling).toBe(6)
    for (let i = 0; i < 12; i++) state = stepAuto(state, mid, 2)
    expect(state.ceiling).toBe(6)
  })

  it('waits for the load average to show a step before stepping down again', () => {
    let state = startAuto(large)
    const ceilings: number[] = []
    for (let i = 0; i < 40; i++) {
      state = stepAuto(state, large, 60)
      ceilings.push(state.ceiling)
    }
    expect(ceilings[2]).toBe(13)
    expect(ceilings[14]).toBe(13)
    expect(ceilings[17]).toBe(12)
  })

  it('never goes below one', () => {
    let state = startAuto(small)
    for (let i = 0; i < 200; i++) state = stepAuto(state, small, 40)
    expect(state.ceiling).toBe(1)
  })

  it('holds in the dead band', () => {
    let state = { ...startAuto(mid), ceiling: 4 }
    for (let i = 0; i < 20; i++) state = stepAuto(state, mid, 9)
    expect(state.ceiling).toBe(4)
  })
})
