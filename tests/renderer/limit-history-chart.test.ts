import { expect, it } from 'vitest'
import {
  FRAME,
  chartLines,
  timeAtX,
  valueAt,
  yOf
} from '../../src/renderer/src/limit-history-chart'
import { t } from '../../src/renderer/src/strings/t'
import { MODEL_FAMILIES } from '../../src/shared/model-family'
import type { LimitPoint } from '../../src/shared/types'

const DAY = 86_400
const NOW = 1_800_000_000
const FROM = NOW - 14 * DAY
const PLOT = FRAME.width - FRAME.left - FRAME.right
const x = (atS: number): string => (FRAME.left + ((atS - FROM) / (14 * DAY)) * PLOT).toFixed(1)
const y = (percent: number): string => yOf(percent).toFixed(1)

it('draws a reading flat until the next one, inside the 14-day frame', () => {
  const [line] = chartLines(
    {
      weekly: [
        [NOW - 2 * DAY, 20, null],
        [NOW - DAY, 40, null]
      ]
    },
    NOW
  )
  expect(line.path).toBe(
    `M${x(NOW - 2 * DAY)} ${y(20)}L${x(NOW - DAY)} ${y(20)}` +
      `L${x(NOW - DAY)} ${y(40)}L${x(NOW)} ${y(40)}`
  )
  expect(line.latest).toBe(40)
})

it('drops to 0 at the moment the window reset, not at the reading after it', () => {
  const reset = NOW - DAY
  const [line] = chartLines(
    {
      fiveHour: [
        [NOW - 2 * DAY, 90, reset],
        [NOW - 3600, 10, null]
      ]
    },
    NOW
  )
  expect(line.path).toContain(`L${x(reset)} ${y(90)}L${x(reset)} ${y(0)}L${x(NOW - 3600)} ${y(0)}`)
})

it('clips readings older than the frame to its left edge and holds the last one until now', () => {
  const [line] = chartLines({ weekly: [[FROM - DAY, 50, null]] }, NOW)
  expect(line.path).toBe(`M${x(FROM)} ${y(50)}L${x(NOW)} ${y(50)}`)
})

it('keeps a value over 100% or under 0% inside the plot', () => {
  expect(yOf(140)).toBe(FRAME.top)
  expect(yOf(-5)).toBe(FRAME.height - FRAME.bottom)
})

it('reads the value at a moment: none before the first reading, 0 once its window has reset', () => {
  const points: LimitPoint[] = [[100, 30, 200]]
  expect(valueAt(points, 99)).toBeNull()
  expect(valueAt(points, 150)).toBe(30)
  expect(valueAt(points, 200)).toBe(0)
})

it('tells the moment under a position, and nothing outside the plot', () => {
  expect(timeAtX(FRAME.left, NOW)).toBe(FROM)
  expect(timeAtX(FRAME.width - FRAME.right, NOW)).toBe(NOW)
  expect(timeAtX(FRAME.left - 1, NOW)).toBeNull()
})

it('orders 5 hours, the week, then each model, each with its own pattern, marker and label', () => {
  const point: LimitPoint[] = [[NOW - DAY, 10, null]]
  const lines = chartLines(
    {
      'weekly:haiku': point,
      'weekly:sonnet': point,
      weekly: point,
      'weekly:fable': point,
      fiveHour: point,
      'weekly:opus': point
    },
    NOW
  )
  expect(lines.map((line) => line.key)).toEqual([
    'fiveHour',
    'weekly',
    ...MODEL_FAMILIES.map((family) => `weekly:${family}`)
  ])
  expect(lines.map((line) => line.label)).toEqual([
    t('limits.short.fiveHour'),
    t('limits.short.weekly'),
    ...MODEL_FAMILIES.map((family) =>
      t('limits.history.modelWeek', { model: t(`limits.model.${family}`) })
    )
  ])
  const looks = lines.map(({ style }) => `${style.dash}|${style.marker}`)
  expect(new Set(looks).size).toBe(lines.length)
})

it('puts a marker on each day the line covers and one at its latest reading', () => {
  const [line] = chartLines({ weekly: [[NOW - 3 * DAY - 60, 20, null]] }, NOW)
  expect(line.markers).toHaveLength(4)
  expect(line.markers.at(-1)).toEqual({ x: FRAME.width - FRAME.right, y: yOf(20) })
})

it('leaves out a series with nothing inside the frame', () => {
  expect(chartLines({ weekly: [[NOW + 60, 20, null]] }, NOW)).toEqual([])
})
