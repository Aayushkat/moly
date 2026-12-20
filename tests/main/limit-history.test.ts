import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forget, parseLimitHistory, prune, record } from '../../src/main/limits/limit-history'
import type { LimitHistory, LimitPoint, LimitSnapshot } from '../../src/shared/types'

const HISTORY_DAYS = 14
const MAX_POINTS = 400
const MAX_SERIES = 128
const NOW = Date.parse('2026-12-18T12:00:00Z')
const DAY_MS = 24 * 60 * 60 * 1000

function snapshot(overrides: Partial<LimitSnapshot> & { at?: number } = {}): LimitSnapshot {
  const { at = NOW, ...rest } = overrides
  return {
    accountId: 'a',
    fiveHour: { usedPct: 10, resetsAt: new Date(NOW + 3_600_000).toISOString() },
    weekly: { usedPct: 20, resetsAt: null },
    fetchedAt: new Date(at).toISOString(),
    source: 'oauth-usage',
    stale: false,
    ...rest
  }
}

const sec = (ms: number): number => Math.floor(ms / 1000)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

describe('record', () => {
  it('stores a point per window at the snapshot time, with per-model series', () => {
    const history = record(
      {},
      [
        snapshot({ at: NOW - 5000, weeklyModels: [{ family: 'opus', usedPct: 7, resetsAt: null }] })
      ],
      Date.now()
    )
    expect(history['a']['fiveHour']).toEqual([[sec(NOW - 5000), 10, sec(NOW + 3_600_000)]])
    expect(history['a']['weekly']).toEqual([[sec(NOW - 5000), 20, null]])
    expect(history['a']['weekly:opus']).toEqual([[sec(NOW - 5000), 7, null]])
  })

  it('adds nothing for a reading that repeats the last one', () => {
    const first = record({}, [snapshot()], NOW)
    const repeated = snapshot({
      at: NOW + 60_000,
      fiveHour: { usedPct: 10.9, resetsAt: new Date(NOW + 3_600_000 + 59_000).toISOString() }
    })
    expect(record(first, [repeated], NOW + 60_000)).toBe(first)
  })

  it('adds a point when usage moves a point or the reset moves a minute', () => {
    const first = record({}, [snapshot()], NOW)
    const used = record(
      first,
      [
        snapshot({
          at: NOW + 1000,
          fiveHour: { usedPct: 11, resetsAt: new Date(NOW + 3_600_000).toISOString() }
        })
      ],
      NOW + 1000
    )
    expect(used['a']['fiveHour']).toHaveLength(2)
    const reset = record(
      first,
      [
        snapshot({
          at: NOW + 1000,
          fiveHour: { usedPct: 10, resetsAt: new Date(NOW + 3_660_000).toISOString() }
        })
      ],
      NOW + 1000
    )
    expect(reset['a']['fiveHour']).toHaveLength(2)
  })

  it('compares with the last stored point, so slow drift still lands', () => {
    let history = record({}, [snapshot({ weekly: { usedPct: 20, resetsAt: null } })], NOW)
    for (const [i, pct] of [20.6, 21.2].entries()) {
      history = record(
        history,
        [snapshot({ at: NOW + (i + 1) * 1000, weekly: { usedPct: pct, resetsAt: null } })],
        NOW + 5000
      )
    }
    expect(history['a']['weekly'].map((p) => p[1])).toEqual([20, 21.2])
  })

  it('skips points behind or at the last one and points far in the future', () => {
    const first = record({}, [snapshot()], NOW)
    const older = snapshot({ at: NOW - 1000, fiveHour: { usedPct: 50, resetsAt: null } })
    const future = snapshot({ at: NOW + 6 * 60_000, fiveHour: { usedPct: 50, resetsAt: null } })
    expect(record(first, [older, future], NOW)['a']['fiveHour']).toHaveLength(1)
  })

  it('skips a window the snapshot does not have', () => {
    expect(record({}, [snapshot({ fiveHour: null, weekly: null })], NOW)).toEqual({})
  })
})

describe('prune', () => {
  it('drops points older than 14 days or more than 5 minutes ahead, and empty records', () => {
    const edge = sec(NOW - HISTORY_DAYS * DAY_MS)
    const history: LimitHistory = {
      a: {
        weekly: [
          [edge - 1, 1, null],
          [edge, 2, null],
          [sec(NOW) + 300, 3, null],
          [sec(NOW) + 301, 4, null]
        ]
      },
      b: { weekly: [[edge - 10, 1, null]] }
    }
    expect(prune(history, NOW)).toEqual({
      a: {
        weekly: [
          [edge, 2, null],
          [sec(NOW) + 300, 3, null]
        ]
      }
    })
  })

  it('keeps the series with the newest readings past the series cap', () => {
    const series = Object.fromEntries(
      Array.from({ length: MAX_SERIES + 1 }, (_, i): [string, LimitPoint[]] => [
        `k${i}`,
        [[sec(NOW) - i, 1, null]]
      ])
    )
    const kept = prune({ a: series }, NOW)['a']
    expect(Object.keys(kept)).toHaveLength(MAX_SERIES)
    expect(kept[`k${MAX_SERIES}`]).toBeUndefined()
  })

  describe('thinning', () => {
    const start = sec(NOW - HISTORY_DAYS * DAY_MS) + 1
    const step = 600
    const points: LimitPoint[] = Array.from({ length: 2000 }, (_, i) => {
      const t = start + i * step
      return [t, i % 50, Math.floor(i / 50) * 10_000 + start + 5000]
    })
    const kept = prune({ a: { weekly: points } }, NOW)['a']['weekly']

    it('stays within the cap, in time order, covering the whole span', () => {
      expect(kept.length).toBeLessThanOrEqual(MAX_POINTS)
      expect(kept[0]).toEqual(points[0])
      expect(kept.at(-1)).toEqual(points.at(-1))
      expect(kept.every((p, i) => i === 0 || p[0] > kept[i - 1][0])).toBe(true)
    })

    it('keeps the newest points whole', () => {
      expect(kept.slice(-100)).toEqual(points.slice(-100))
    })

    it('keeps both sides of a reset', () => {
      const olderPoints = points.slice(0, 1900)
      for (let i = 50; i < 1900; i += 50) {
        expect(kept).toContainEqual(olderPoints[i - 1])
        expect(kept).toContainEqual(olderPoints[i])
      }
    })

    it('keeps the first point and the span when resets flap on every point', () => {
      const flapping: LimitPoint[] = points.map((p, i) => [p[0], p[1], i % 2 ? null : p[0]])
      const result = prune({ a: { weekly: flapping } }, NOW)['a']['weekly']
      expect(result.length).toBeLessThanOrEqual(MAX_POINTS)
      expect(result[0]).toEqual(flapping[0])
      expect(result.at(-1)).toEqual(flapping.at(-1))
    })

    it('keeps the older side of a reset right before the newest stretch', () => {
      const edge = 2000 - 100
      const shifted: LimitPoint[] = points.map((p, i) => [p[0], p[1], i < edge ? 1 : 9999999])
      expect(prune({ a: { weekly: shifted } }, NOW)['a']['weekly']).toContainEqual(
        shifted[edge - 1]
      )
    })

    it('spreads the older points instead of dropping the oldest days', () => {
      const flat: LimitPoint[] = points.map((p) => [p[0], p[1], null])
      const spread = prune({ a: { weekly: flat } }, NOW)['a']['weekly']
      const older = spread.slice(0, -100)
      const gaps = older.slice(1).map((p, i) => p[0] - older[i][0])
      expect(Math.max(...gaps)).toBeLessThan((flat[flat.length - 100][0] - flat[0][0]) / 150)
    })
  })
})

describe('forget', () => {
  it('removes one account and leaves the others', () => {
    const history: LimitHistory = { a: { weekly: [[1, 1, null]] }, b: { weekly: [[2, 2, null]] } }
    expect(forget(history, 'a')).toEqual({ b: { weekly: [[2, 2, null]] } })
  })
})

describe('parseLimitHistory', () => {
  it('keeps good entries and drops bad points, series and accounts', () => {
    const parsed = parseLimitHistory({
      a: {
        weekly: [[1, 5, null], 'x', [2, 'y', null], [3, 6, 9], [3, 7, null], [2, 1, null]],
        bad: 'nope',
        empty: []
      },
      b: 'nope',
      c: {}
    })
    expect(parsed).toEqual({
      a: {
        weekly: [
          [1, 5, null],
          [3, 6, 9]
        ]
      }
    })
  })

  it('returns an empty history for a value of the wrong shape', () => {
    expect(parseLimitHistory(null)).toEqual({})
    expect(parseLimitHistory([1])).toEqual({})
  })

  it('drops an account named __proto__ without touching the prototype', () => {
    const parsed = parseLimitHistory(JSON.parse('{"__proto__":{"weekly":[[1,1,null]]}}'))
    expect(Object.keys(parsed)).toEqual([])
    expect(({} as Record<string, unknown>)['weekly']).toBeUndefined()
  })
})
