import { z } from 'zod'
import { modelWeekKey } from '../../shared/model-family'
import {
  LIMIT_HISTORY_DAYS,
  LIMIT_WINDOWS,
  type LimitHistory,
  type LimitWindow,
  type LimitPoint,
  type LimitSnapshot
} from '../../shared/types'

const MAX_POINTS = 400
const MAX_SERIES = 128
const RECENT_POINTS = 100
const FUTURE_TOLERANCE_S = 5 * 60
const MIN_PCT_CHANGE = 1
const RESET_TOLERANCE_S = 60
const DAY_S = 24 * 60 * 60

type Series = Record<string, LimitPoint[]>

function seconds(ms: number): number {
  return Math.floor(ms / 1000)
}

// Reset times are read twice with a little jitter; only a real shift, or a reset appearing or
// vanishing, counts as movement.
function resetShift(a: number | null, b: number | null): number {
  if (a === null || b === null) return a === b ? 0 : Infinity
  return Math.abs(a - b)
}

function repeats(last: LimitPoint, point: LimitPoint): boolean {
  return (
    Math.abs(point[1] - last[1]) < MIN_PCT_CHANGE &&
    resetShift(last[2], point[2]) < RESET_TOLERANCE_S
  )
}

function windowsOf(snapshot: LimitSnapshot): [string, LimitWindow | null][] {
  return [
    ...LIMIT_WINDOWS.map((key): [string, LimitWindow | null] => [key, snapshot[key]]),
    ...(snapshot.weeklyModels ?? []).map((w): [string, LimitWindow] => [modelWeekKey(w.family), w])
  ]
}

function withPoint(
  history: LimitHistory,
  accountId: string,
  key: string,
  point: LimitPoint
): LimitHistory {
  const series: Series = history[accountId] ?? {}
  const points = series[key]
  const last = points?.at(-1)
  if (last && (point[0] <= last[0] || repeats(last, point))) return history
  return { ...history, [accountId]: { ...series, [key]: [...(points ?? []), point] } }
}

export function record(
  history: LimitHistory,
  snapshots: LimitSnapshot[],
  nowMs: number
): LimitHistory {
  let next = history
  for (const snapshot of snapshots) {
    const fetchedMs = Date.parse(snapshot.fetchedAt)
    if (Number.isNaN(fetchedMs) || seconds(fetchedMs) > seconds(nowMs) + FUTURE_TOLERANCE_S)
      continue
    for (const [key, window] of windowsOf(snapshot)) {
      if (!window) continue
      const resetsMs = Date.parse(window.resetsAt ?? '')
      const resets = Number.isNaN(resetsMs) ? null : seconds(resetsMs)
      next = withPoint(next, snapshot.accountId, key, [seconds(fetchedMs), window.usedPct, resets])
    }
  }
  return next
}

// Keeps every point of the newest stretch, both sides of each reset and the first point, and
// spreads the rest one per equal time slice, so the whole span stays covered and drops stay visible.
function thin(points: LimitPoint[]): LimitPoint[] {
  if (points.length <= MAX_POINTS) return points
  const recentFrom = points.length - RECENT_POINTS
  const olderBudget = MAX_POINTS - RECENT_POINTS
  const resetSides = new Set<number>()
  for (let i = 1; i <= recentFrom; i++) {
    if (resetShift(points[i - 1][2], points[i][2]) >= RESET_TOLERANCE_S) {
      resetSides.add(i - 1)
      if (i < recentFrom) resetSides.add(i)
    }
  }
  resetSides.delete(0)
  // The first point and at least one slice always stay, so the span is covered however many resets flap.
  const kept = new Set([0, ...[...resetSides].sort((a, b) => a - b).slice(-(olderBudget - 2))])
  const slices = olderBudget - kept.size
  const first = points[0][0]
  const span = points[recentFrom - 1][0] - first + 1
  const latestInSlice = new Map<number, number>()
  for (let i = 0; i < recentFrom; i++) {
    if (!kept.has(i)) latestInSlice.set(Math.floor(((points[i][0] - first) * slices) / span), i)
  }
  for (const i of latestInSlice.values()) kept.add(i)
  for (let i = recentFrom; i < points.length; i++) kept.add(i)
  return [...kept].sort((a, b) => a - b).map((i) => points[i])
}

function pruneSeries(series: Series, nowMs: number): Series {
  const oldest = seconds(nowMs) - LIMIT_HISTORY_DAYS * DAY_S
  const newest = seconds(nowMs) + FUTURE_TOLERANCE_S
  const live = Object.entries(series)
    .map(([key, points]): [string, LimitPoint[]] => [
      key,
      thin(points.filter((p) => p[0] >= oldest && p[0] <= newest))
    ])
    .filter(([, points]) => points.length > 0)
    .sort((a, b) => (b[1].at(-1)?.[0] ?? 0) - (a[1].at(-1)?.[0] ?? 0))
  return Object.fromEntries(live.slice(0, MAX_SERIES))
}

export function prune(history: LimitHistory, nowMs: number): LimitHistory {
  return Object.fromEntries(
    Object.entries(history)
      .map(([accountId, series]): [string, Series] => [accountId, pruneSeries(series, nowMs)])
      .filter(([, series]) => Object.keys(series).length > 0)
  )
}

export function forget(history: LimitHistory, accountId: string): LimitHistory {
  return Object.fromEntries(Object.entries(history).filter(([id]) => id !== accountId))
}

const pointSchema = z.tuple([z.number(), z.number(), z.number().nullable()])
const recordSchema = z.record(z.string(), z.unknown())

function parseSeries(value: unknown): LimitPoint[] {
  const points: LimitPoint[] = []
  for (const raw of Array.isArray(value) ? value : []) {
    const point = pointSchema.safeParse(raw).data
    if (point && point[0] > (points.at(-1)?.[0] ?? -Infinity)) points.push(point)
  }
  return points
}

// Bad entries cost only themselves: a malformed point, series or account is dropped, and points
// that do not run forward in time are too, so a chart never draws backwards.
export function parseLimitHistory(value: unknown): LimitHistory {
  const accounts = recordSchema.safeParse(value).data ?? {}
  return Object.fromEntries(
    Object.entries(accounts)
      .map(([accountId, raw]): [string, Series] => [
        accountId,
        Object.fromEntries(
          Object.entries(recordSchema.safeParse(raw).data ?? {})
            .map(([key, points]): [string, LimitPoint[]] => [key, parseSeries(points)])
            .filter(([, points]) => points.length > 0)
        )
      ])
      .filter(([, series]) => Object.keys(series).length > 0)
  )
}
