import { describe, expect, it } from 'vitest'
import { daysToRead } from '../../src/renderer/src/archived-days'
import type { DaySummary } from '../../src/shared/orchestrator/state'

describe('daysToRead', () => {
  const summary = (day: string, events: number): DaySummary => ({
    day,
    events,
    messages: 0,
    merged: 0,
    stuck: 0
  })
  const days = [summary('2026-11-10', 5), summary('2026-11-11', 7)]

  it('reads open days that were not read, or were read with fewer events, and not days that failed', () => {
    const open = new Set(['fold:2026-11-10', 'fold:2026-11-11'])
    expect(daysToRead(days, open, {}, new Set())).toEqual(['2026-11-10', '2026-11-11'])
    expect(daysToRead(days, open, { '2026-11-10': 5, '2026-11-11': 6 }, new Set())).toEqual([
      '2026-11-11'
    ])
    expect(daysToRead(days, open, { '2026-11-10': 5, '2026-11-11': 9 }, new Set())).toEqual([])
    expect(daysToRead(days, open, {}, new Set(['2026-11-10']))).toEqual(['2026-11-11'])
    expect(daysToRead(days, new Set(), {}, new Set())).toEqual([])
  })
})
