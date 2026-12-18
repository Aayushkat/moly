import { isRecord } from './record'
import type { SessionCost, SessionTokens } from './types'

// `amount` is the agent's running total. A total below the last one reported means the count
// began again (a resumed session), so it is all spent on top of what was already counted.
export function withCost(
  previous: SessionCost | undefined,
  amount: number,
  day: string
): SessionCost {
  const last = previous?.reported ?? 0
  const spent = amount >= last ? amount - last : amount
  const todayBefore = previous?.day === day ? previous.todayUsd : 0
  return {
    ...previous,
    usd: (previous?.usd ?? 0) + spent,
    reported: amount,
    day,
    todayUsd: todayBefore + spent
  }
}

function tokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

// Input and output must both be reported; a missing or malformed figure is "not reported",
// never zero. Cache figures an agent without caching leaves out count as none.
export function parseSessionTokens(usage: unknown): SessionTokens | null {
  if (!isRecord(usage)) return null
  const input = tokenCount(usage.inputTokens)
  const output = tokenCount(usage.outputTokens)
  if (input === null || output === null) return null
  return {
    input,
    output,
    cacheRead: tokenCount(usage.cachedReadTokens) ?? 0,
    cacheWrite: tokenCount(usage.cachedWriteTokens) ?? 0
  }
}

function addTokens(before: SessionTokens | undefined, turn: SessionTokens): SessionTokens {
  return {
    input: (before?.input ?? 0) + turn.input,
    output: (before?.output ?? 0) + turn.output,
    cacheRead: (before?.cacheRead ?? 0) + turn.cacheRead,
    cacheWrite: (before?.cacheWrite ?? 0) + turn.cacheWrite
  }
}

// The costs of several sessions as one record; `day` is the day whose spend counts as today.
// Null when none of them reported anything.
export function sumCosts(costs: readonly SessionCost[], day: string): SessionCost | null {
  if (costs.length === 0) return null
  const tokens = costs.flatMap((cost) => (cost.tokens ? [cost.tokens] : []))
  const model = costs.findLast((cost) => cost.model)?.model
  const priced = costs.filter((cost) => cost.usd !== undefined)
  return {
    ...(priced.length > 0 ? { usd: priced.reduce((sum, cost) => sum + (cost.usd ?? 0), 0) } : {}),
    reported: 0,
    day,
    todayUsd: costs.reduce((sum, cost) => sum + (cost.day === day ? cost.todayUsd : 0), 0),
    ...(tokens.length > 0
      ? {
          tokens: tokens.reduce((all, one) => addTokens(all, one))
        }
      : {}),
    ...(model ? { model } : {}),
    workMs: costs.reduce((sum, cost) => sum + (cost.workMs ?? 0), 0)
  }
}

export function withTurnRecord(
  previous: SessionCost | undefined,
  turn: { tokens: SessionTokens | null; workMs: number; model: string | null },
  day: string
): SessionCost {
  const base = previous ?? { reported: 0, day, todayUsd: 0 }
  return {
    ...base,
    ...(turn.tokens ? { tokens: addTokens(base.tokens, turn.tokens) } : {}),
    workMs: (base.workMs ?? 0) + Math.max(0, turn.workMs),
    ...(turn.model ? { model: turn.model } : {})
  }
}
