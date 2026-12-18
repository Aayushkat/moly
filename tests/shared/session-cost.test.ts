import { describe, expect, it } from 'vitest'
import {
  parseSessionTokens,
  sumCosts,
  withCost,
  withTurnRecord
} from '../../src/shared/session-cost'
import type { SessionCost } from '../../src/shared/types'

const DAY = '2026-11-19'

describe('parseSessionTokens', () => {
  it('reads input, output and cache counts', () => {
    expect(
      parseSessionTokens({
        inputTokens: 10,
        outputTokens: 4,
        cachedReadTokens: 7,
        cachedWriteTokens: 2
      })
    ).toEqual({ input: 10, output: 4, cacheRead: 7, cacheWrite: 2 })
  })

  it('counts cache figures an agent leaves out as none', () => {
    expect(parseSessionTokens({ inputTokens: 3, outputTokens: 1 })).toEqual({
      input: 3,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0
    })
  })

  it.each([undefined, null, 'x', {}, { inputTokens: 3 }, { inputTokens: 'a', outputTokens: 1 }])(
    'says not reported for %j, never zero',
    (usage) => {
      expect(parseSessionTokens(usage)).toBeNull()
    }
  )
})

describe('withTurnRecord', () => {
  const turn = { tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }, workMs: 500 }

  it('starts a record without inventing a dollar amount', () => {
    expect(withTurnRecord(undefined, { ...turn, model: 'm1' }, DAY)).toEqual({
      reported: 0,
      day: DAY,
      todayUsd: 0,
      tokens: turn.tokens,
      workMs: 500,
      model: 'm1'
    })
  })

  it('adds turns up and keeps earlier tokens when a turn reports none', () => {
    const before: SessionCost = { usd: 1, reported: 1, day: DAY, todayUsd: 1 }
    const first = withTurnRecord(before, { ...turn, model: 'm1' }, DAY)
    const second = withTurnRecord(first, { tokens: null, workMs: 250, model: null }, DAY)
    expect(second).toMatchObject({ usd: 1, tokens: turn.tokens, workMs: 750, model: 'm1' })
  })

  it('leaves tokens out when no turn ever reported them', () => {
    const record = withTurnRecord(undefined, { tokens: null, workMs: 5, model: null }, DAY)
    expect('tokens' in record).toBe(false)
  })

  it('survives a dollar update', () => {
    const record = withTurnRecord(undefined, { ...turn, model: 'm1' }, DAY)
    expect(withCost(record, 2, DAY)).toMatchObject({
      usd: 2,
      tokens: turn.tokens,
      workMs: 500,
      model: 'm1'
    })
  })
})

describe('sumCosts', () => {
  const tokens = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }

  it('adds dollars, tokens and work time, counts only today from today, and keeps the last model', () => {
    const costs = [
      { usd: 2, reported: 2, day: DAY, todayUsd: 1, tokens, model: 'm1', workMs: 10 },
      { usd: 3, reported: 3, day: '2026-01-01', todayUsd: 3, tokens, model: 'm2', workMs: 5 }
    ]
    expect(sumCosts(costs, DAY)).toEqual({
      usd: 5,
      reported: 0,
      day: DAY,
      todayUsd: 1,
      tokens: { input: 2, output: 4, cacheRead: 6, cacheWrite: 8 },
      model: 'm2',
      workMs: 15
    })
  })

  it('leaves the dollars out when no session reported any', () => {
    expect(sumCosts([{ reported: 0, day: DAY, todayUsd: 0, workMs: 5 }], DAY)).not.toHaveProperty(
      'usd'
    )
  })

  it('gives nothing for no sessions', () => {
    expect(sumCosts([], DAY)).toBeNull()
  })
})
