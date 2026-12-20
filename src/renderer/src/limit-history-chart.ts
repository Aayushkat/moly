import { MODEL_FAMILIES, modelWeekKey, type ModelFamily } from '../../shared/model-family'
import { DAY_MS } from '../../shared/sessions'
import { LIMIT_HISTORY_DAYS, type AccountLimitHistory, type LimitPoint } from '../../shared/types'
import { t } from './strings/t'

const DAY_S = DAY_MS / 1000
const SPAN_S = LIMIT_HISTORY_DAYS * DAY_S
// Each line's daily markers sit this much later than the line before's, so equal values never
// hide one another's shape.
const MARKER_STAGGER_S = 3 * 60 * 60

export const FRAME = { width: 440, height: 76, left: 30, right: 4, top: 4, bottom: 14 } as const
export const GRID_PERCENTS = [0, 50, 100] as const

export type MarkerShape = 'circle' | 'square' | 'triangle' | 'diamond' | 'down' | 'cross'

// Lines are told apart by dash pattern and marker shape, never by colour. faint: drawn in the
// lighter ink, for the 5-hour line that saws up and down behind the weekly ones.
export interface LineStyle {
  dash: string
  marker: MarkerShape
  faint: boolean
}

// Keyed by every family, so a family added to MODEL_FAMILIES does not compile until it has a look of its own.
const MODEL_STYLES: Record<ModelFamily, LineStyle> = {
  opus: { dash: '1.5 2.5', marker: 'triangle', faint: false },
  sonnet: { dash: '7 2 1.5 2', marker: 'diamond', faint: false },
  fable: { dash: '9 3', marker: 'down', faint: false },
  haiku: { dash: '3 2', marker: 'cross', faint: false }
}

// In drawing and legend order: 5 hours, the week, then each model's week.
const LINES: { key: string; label: () => string; style: LineStyle }[] = [
  {
    key: 'fiveHour',
    label: () => t('limits.short.fiveHour'),
    style: { dash: '', marker: 'circle', faint: true }
  },
  {
    key: 'weekly',
    label: () => t('limits.short.weekly'),
    style: { dash: '5 3', marker: 'square', faint: false }
  },
  ...MODEL_FAMILIES.map((family) => ({
    key: modelWeekKey(family),
    label: () => t('limits.history.modelWeek', { model: t(`limits.model.${family}`) }),
    style: MODEL_STYLES[family]
  }))
]

export interface Point {
  x: number
  y: number
}

export interface ChartLine {
  key: string
  label: string
  style: LineStyle
  path: string
  markers: Point[]
  latest: number | null
}

function xOf(atS: number, nowS: number): number {
  const plot = FRAME.width - FRAME.left - FRAME.right
  return FRAME.left + ((atS - (nowS - SPAN_S)) / SPAN_S) * plot
}

export function yOf(percent: number): number {
  const clamped = Math.min(100, Math.max(0, percent))
  return FRAME.top + (1 - clamped / 100) * (FRAME.height - FRAME.top - FRAME.bottom)
}

// The moment under a horizontal position in the frame, or null outside the plot.
export function timeAtX(x: number, nowS: number): number | null {
  const plot = FRAME.width - FRAME.left - FRAME.right
  if (x < FRAME.left || x > FRAME.width - FRAME.right) return null
  return nowS - SPAN_S + ((x - FRAME.left) / plot) * SPAN_S
}

// A reading holds until the next one; once its window has reset it counts as 0.
export function valueAt(points: LimitPoint[], atS: number): number | null {
  let value: number | null = null
  for (const [readAt, used, resetsAt] of points) {
    if (readAt > atS) break
    value = resetsAt !== null && resetsAt <= atS ? 0 : used
  }
  return value
}

// Corners of the step line inside the frame: flat until the next reading, straight down to 0 at
// the moment a window resets rather than at the reading after it.
function corners(points: LimitPoint[], nowS: number): [number, number][] {
  const fromS = nowS - SPAN_S
  const out: [number, number][] = []
  points.forEach(([readAt, used, resetsAt], index) => {
    const start = Math.max(readAt, fromS)
    const end = Math.min(points[index + 1]?.[0] ?? nowS, nowS)
    if (end <= start) return
    if (resetsAt !== null && resetsAt > start && resetsAt < end) {
      out.push([start, used], [resetsAt, used], [resetsAt, 0], [end, 0])
      return
    }
    const held = resetsAt !== null && resetsAt <= start ? 0 : used
    out.push([start, held], [end, held])
  })
  return out
}

function pathOf(points: LimitPoint[], nowS: number): string {
  return corners(points, nowS)
    .map(
      ([atS, percent], i) =>
        `${i ? 'L' : 'M'}${xOf(atS, nowS).toFixed(1)} ${yOf(percent).toFixed(1)}`
    )
    .join('')
}

// One marker a day along the line, staggered per line, and one at its latest reading.
function markersOf(points: LimitPoint[], nowS: number, index: number): Point[] {
  const first = points[0]?.[0] ?? nowS
  const times = Array.from(
    { length: LIMIT_HISTORY_DAYS - 1 },
    (_, day) => nowS - (LIMIT_HISTORY_DAYS - 1 - day) * DAY_S + index * MARKER_STAGGER_S
  ).filter((atS) => atS >= first && atS < nowS)
  return [...times, nowS].flatMap((atS) => {
    const value = valueAt(points, atS)
    return value === null ? [] : [{ x: xOf(atS, nowS), y: yOf(value) }]
  })
}

export function chartLines(history: AccountLimitHistory, nowS: number): ChartLine[] {
  return LINES.flatMap(({ key, label, style }) => {
    const points = history[key]
    const path = points ? pathOf(points, nowS) : ''
    return path ? [{ key, label: label(), style, path, points }] : []
  }).map(({ points, ...line }, index) => ({
    ...line,
    markers: markersOf(points, nowS, index),
    latest: valueAt(points, nowS)
  }))
}

export function dayTicks(nowS: number): number[] {
  return Array.from({ length: LIMIT_HISTORY_DAYS + 1 }, (_, day) => xOf(nowS - day * DAY_S, nowS))
}
