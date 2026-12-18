import { expect, it } from 'vitest'
import { weekStart } from '../../src/shared/day'
import { parseGrokUsage, weekUsage, withTurn } from '../../src/shared/grok-usage'
import type { GrokTurnUsage } from '../../src/shared/types'

const monday = new Date(2026, 10, 9, 0, 0, 0).getTime()
const turn = (accountId: string, at: number, usd: number, tokens: number): GrokTurnUsage => ({
  accountId,
  endedAt: new Date(at).toISOString(),
  costUsdTicks: usd * 1e10,
  tokens
})

it('the week starts on Monday 00:00 local time', () => {
  expect(new Date(monday).getDay()).toBe(1)
  expect(weekStart(monday)).toBe(monday)
  expect(weekStart(monday + 6 * 86_400_000 + 3_600_000)).toBe(monday)
  expect(weekStart(monday + 7 * 86_400_000)).toBe(monday + 7 * 86_400_000)
})

it("sums and counts an account's turns of this week and drops them at the Monday reset", () => {
  const turns = [
    turn('g1', monday + 1_000, 0.25, 100_000),
    turn('g1', monday + 86_400_000, 0.32, 400_000),
    turn('g2', monday + 1_000, 5, 1)
  ]
  const sunday = monday + 6 * 86_400_000
  expect(weekUsage(turns, 'g1', sunday)).toEqual({
    costUsdTicks: 5.7e9,
    tokens: 500_000,
    turns: 2
  })
  expect(weekUsage(turns, 'g1', monday + 7 * 86_400_000)).toEqual({
    costUsdTicks: 0,
    tokens: 0,
    turns: 0
  })
})

it('last week turns are not counted and are pruned when a turn is recorded', () => {
  const lastWeek = turn('g1', monday - 1, 1, 1)
  const thisWeek = turn('g1', monday + 5, 2, 2)
  expect(weekUsage([lastWeek, thisWeek], 'g1', monday + 10)).toEqual({
    costUsdTicks: 2e10,
    tokens: 2,
    turns: 1
  })
  expect(withTurn([lastWeek], thisWeek, monday + 10)).toEqual([thisWeek])
})

it.each([
  [
    {
      totalTokens: 15,
      costUsdTicks: 5e9,
      modelUsage: { 'grok-4': { totalTokens: 15, costUsdTicks: 5e9 } }
    },
    { costUsdTicks: 5e9, tokens: 15 }
  ],
  [
    {
      totalTokens: 8,
      modelUsage: { a: { costUsdTicks: 1e9 }, b: { costUsdTicks: 2e9 } }
    },
    { costUsdTicks: 3e9, tokens: 8 }
  ],
  [{}, null],
  [undefined, null],
  ['x', null]
])('reads the turn usage %j', (usage, expected) => {
  expect(parseGrokUsage(usage)).toEqual(expected)
})
