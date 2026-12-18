import { weekStart } from './day'
import { isRecord } from './record'
import type { GrokTurnUsage } from './types'

export const TICKS_PER_USD = 1e10

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

// `_meta.usage` is flat; its cost is missing on some paths, then the per-model rows carry it.
export function parseGrokUsage(
  usage: unknown
): Pick<GrokTurnUsage, 'costUsdTicks' | 'tokens'> | null {
  if (!isRecord(usage)) return null
  const perModel = isRecord(usage.modelUsage)
    ? Object.values(usage.modelUsage).filter(isRecord)
    : []
  const costUsdTicks =
    count(usage.costUsdTicks) || perModel.reduce((sum, entry) => sum + count(entry.costUsdTicks), 0)
  const tokens = count(usage.totalTokens)
  return costUsdTicks > 0 || tokens > 0 ? { costUsdTicks, tokens } : null
}

export function weekUsage(
  turns: readonly GrokTurnUsage[],
  accountId: string,
  now: number
): { costUsdTicks: number; tokens: number; turns: number } {
  const since = weekStart(now)
  return turns
    .filter((turn) => turn.accountId === accountId && Date.parse(turn.endedAt) >= since)
    .reduce(
      (total, turn) => ({
        costUsdTicks: total.costUsdTicks + turn.costUsdTicks,
        tokens: total.tokens + turn.tokens,
        turns: total.turns + 1
      }),
      { costUsdTicks: 0, tokens: 0, turns: 0 }
    )
}

export function withTurn(
  turns: readonly GrokTurnUsage[],
  turn: GrokTurnUsage,
  now: number
): GrokTurnUsage[] {
  const since = weekStart(now)
  return [...turns, turn].filter(({ endedAt }) => Date.parse(endedAt) >= since)
}
