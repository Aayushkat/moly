import { describe, expect, it } from 'vitest'
import { dayOf } from '../../src/shared/day'
import type { FoldMarker } from '../../src/renderer/src/chat-thread'
import { foldMonths, monthName } from '../../src/renderer/src/rail-months'
import type { RailEntry } from '../../src/renderer/src/turn-rail'

const TODAY = '2026-12-10'

function marker(day: string | undefined, counts: Partial<FoldMarker> = {}): FoldMarker {
  return {
    id: `fold:${day ?? 'earlier'}`,
    day,
    label: day ?? 'Earlier',
    size: 0,
    first: '',
    last: '',
    events: 0,
    messages: 0,
    merged: 0,
    stuck: 0,
    ...counts
  }
}

const bar = (day: string | undefined, counts: Partial<FoldMarker> = {}): RailEntry => ({
  kind: 'bar',
  id: marker(day).id,
  fold: marker(day, counts)
})

const tick = (id: string, group?: FoldMarker): RailEntry => ({
  kind: 'tick',
  id,
  place: 0,
  group,
  turn: { id, text: id, answer: '' }
})

const shape = (entries: RailEntry[]): string[] =>
  entries.map((entry) => {
    const label = entry.kind === 'month' ? undefined : entry.label
    return `${entry.kind}:${entry.id}${label ? `:${label}` : ''}`
  })

describe('foldMonths', () => {
  it('folds each past month into one bar and keeps the current month’s days and today’s turns', () => {
    const entries = foldMonths(
      [
        bar('2026-10-30'),
        bar('2026-10-31'),
        bar('2026-11-02'),
        tick('n1'),
        bar('2026-11-29'),
        bar('2026-12-01'),
        bar('2026-12-09'),
        tick('today')
      ],
      TODAY
    )
    expect(shape(entries)).toEqual([
      'month:fold:2026-10-30',
      'month:fold:2026-11-02',
      'bar:fold:2026-12-01:Dec',
      'bar:fold:2026-12-09',
      'tick:today'
    ])
  })

  it('adds up a month’s days, events, messages, merged and stuck, with its busiest day and range', () => {
    const [month] = foldMonths(
      [
        bar('2026-11-05', { events: 10, messages: 2, merged: 3, stuck: 1 }),
        bar('2026-11-19', { events: 100, messages: 20, merged: 12, stuck: 0 }),
        bar('2026-11-20', { events: 5, messages: 1, merged: 12, stuck: 2 }),
        bar('2026-11-30', { events: 1, messages: 1, merged: 0, stuck: 0 })
      ],
      TODAY
    )
    expect(month).toMatchObject({
      kind: 'month',
      month: {
        month: '2026-11',
        days: 4,
        events: 116,
        messages: 24,
        merged: 27,
        stuck: 3,
        busiest: { day: '2026-11-19', merged: 12 },
        from: '2026-11-05',
        to: '2026-11-30'
      }
    })
  })

  it('folds a month with one day and names no busiest day when nothing merged', () => {
    const entries = foldMonths([bar('2026-11-30', { messages: 4 }), tick('today')], TODAY)
    expect(shape(entries)).toEqual(['month:fold:2026-11-30', 'tick:today:Dec'])
    expect(entries[0]).toMatchObject({ month: { days: 1, messages: 4, busiest: undefined } })
  })

  it('keeps the turns of an opened past day inside its month and counts that day', () => {
    const open = marker('2026-11-30', { messages: 3, merged: 2 })
    const entries = foldMonths(
      [bar('2026-11-29', { merged: 1 }), tick('a', open), tick('b', open), tick('today')],
      TODAY
    )
    expect(shape(entries)).toEqual(['month:fold:2026-11-29', 'tick:today:Dec'])
    expect(entries[0]).toMatchObject({ month: { days: 2, merged: 3, to: '2026-11-30' } })
  })

  it('takes the opened first day’s marker id for the month', () => {
    const open = marker('2026-11-01')
    const entries = foldMonths([tick('a', open), bar('2026-11-02')], TODAY)
    expect(shape(entries)).toEqual(['month:fold:2026-11-01'])
  })

  it('labels today’s first turn when the current month has no earlier day', () => {
    const entries = foldMonths([bar('2026-11-30'), tick('today'), tick('later')], TODAY)
    expect(shape(entries)).toEqual(['month:fold:2026-11-30', 'tick:today:Dec', 'tick:later'])
  })

  it('leaves a session chat’s undated block and its turns as they are', () => {
    const entries = [bar(undefined), tick('a'), tick('b')]
    expect(foldMonths(entries, TODAY)).toEqual(entries)
  })

  it('puts a day that starts at local midnight in its own month', () => {
    const today = dayOf(new Date(2026, 11, 1, 0, 0))
    const entries = foldMonths(
      [bar(dayOf(new Date(2026, 10, 30, 23, 59))), bar(dayOf(new Date(2026, 11, 1, 0, 0)))],
      today
    )
    expect(shape(entries)).toEqual(['month:fold:2026-11-30', 'bar:fold:2026-12-01:Dec'])
  })
})

describe('monthName', () => {
  it('names a month of this year without the year and one of another year with it', () => {
    const now = new Date(2026, 11, 10)
    expect(monthName('2026-11', now)).toBe('November')
    expect(monthName('2025-12', now)).toBe('December 2025')
  })
})
