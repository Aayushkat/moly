import { LIMIT_WINDOWS, type AgentKind, type LimitSnapshot } from './types'

// Only Claude has a 5-hour window for Moly to start: Codex has a weekly limit only, Grok none.
export function startsWindow(vendor: AgentKind): boolean {
  return vendor === 'claude'
}

export function windowStarts(
  snapshot: LimitSnapshot
): { window: (typeof LIMIT_WINDOWS)[number]; at: number }[] {
  return LIMIT_WINDOWS.flatMap((window) => {
    const value = snapshot[window]
    if (window === 'weekly' && !value) return []
    const reset = Date.parse(value?.resetsAt ?? '')
    if (Number.isFinite(reset)) return [{ window, at: reset }]
    return value && value.usedPct > 0 ? [] : [{ window, at: 0 }]
  })
}
