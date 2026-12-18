import { windowStarts } from '../../shared/limit-windows'
import {
  FAILED_READ_RETRY_MS,
  SIGN_IN_CHECK_INTERVAL_MS,
  USAGE_READ_INTERVAL_MS
} from '../../shared/read-cadence'
import { LIMIT_WINDOWS, type AgentKind, type LimitSnapshot } from '../../shared/types'
import { ageLabel, clockTime, countdownLabel, dayClockTime, resetTime } from './format'
import { hasFiveHourWindow, resetPassed, ringPercent, withoutElapsed } from './limits'
import { t } from './strings/t'

export interface WindowRow {
  key: (typeof LIMIT_WINDOWS)[number]
  label: string
  percent: number | undefined
  stale: boolean
  text: string
}

const MINUTE_MS = 60_000
const NUMERIC_RUN = /((?:[A-Z][a-z]{2} )?\d{2}:\d{2}|\d+%)/

export function monoRuns(text: string): { text: string; mono: boolean }[] {
  return text
    .split(NUMERIC_RUN)
    .map((run, index) => ({ text: run, mono: index % 2 === 1 }))
    .filter(({ text: run }) => run !== '')
}

export function windowRows(
  snapshot: LimitSnapshot | undefined,
  vendor: AgentKind,
  now: Date,
  signedOut: boolean
): WindowRow[] {
  const shown = withoutElapsed(snapshot, now)
  return LIMIT_WINDOWS.filter((key) => key === 'weekly' || hasFiveHourWindow(vendor)).map((key) => {
    const label = t(`limits.short.${key}`)
    const value = snapshot?.[key]
    if (signedOut || !value)
      return { key, label, percent: undefined, stale: false, text: t('limits.noPercent') }
    const time = value.resetsAt
      ? key === 'weekly'
        ? dayClockTime(value.resetsAt)
        : resetTime(value.resetsAt, now)
      : null
    if (value.usedPct >= 100) {
      const passed = resetPassed(value, now)
      return {
        key,
        label,
        percent: passed ? 0 : 100,
        stale: false,
        text: !time
          ? t('limits.reached')
          : t(passed ? 'limits.resetAt' : 'limits.reachedReset', { time })
      }
    }
    const percent = ringPercent(shown?.[key]?.usedPct) ?? 0
    const base = time
      ? t('limits.usedResets', { percent, time })
      : key === 'fiveHour'
        ? t('limits.notStarted', { percent })
        : t('limits.percentOnly', { percent })
    return {
      key,
      label,
      percent,
      stale: !!snapshot?.stale,
      text: snapshot?.stale
        ? t('limits.staleRow', {
            text: base,
            asOf: t('limits.asOf', { time: clockTime(snapshot.fetchedAt) })
          })
        : base
    }
  })
}

export function lastReadText(snapshot: LimitSnapshot | undefined, now: Date): string | null {
  if (!snapshot || (snapshot.readFailure && !snapshot.fiveHour && !snapshot.weekly)) return null
  const elapsed = now.getTime() - Date.parse(snapshot.fetchedAt)
  return elapsed < MINUTE_MS
    ? t('limits.readNow')
    : t('limits.readAgo', { age: ageLabel(snapshot.fetchedAt, now) })
}

function nextTryText(nextReadAt: string, now: Date): string {
  const ms = Date.parse(nextReadAt) - now.getTime()
  if (ms <= 0) return t('limits.tryingNow')
  const wait = Math.ceil(minutes(ms))
  return t('limits.nextTry', {
    time: wait < 60 ? t('limits.minutes', { count: wait }) : countdownLabel(ms / 1000)
  })
}

export function readFailureView(
  snapshot: LimitSnapshot | undefined,
  now: Date
): { text: string; retry: boolean; signIn: boolean } | null {
  const kind = snapshot?.readFailure
  if (!snapshot || !kind) return null
  const why = t(`errors.usage.${kind}`)
  return {
    text: snapshot.nextReadAt
      ? t('limits.failureNextTry', { why, nextTry: nextTryText(snapshot.nextReadAt, now) })
      : why,
    retry: kind !== 'terminationFailed',
    signIn: kind === 'unauthorized'
  }
}

export function autoStartStatus(
  snapshot: LimitSnapshot | undefined,
  now: Date
): { text: string; error: boolean } | null {
  if (!snapshot) return null
  const started = snapshot.windowStart
  if (started && 'error' in started) return { text: started.error, error: true }
  if (started && Date.parse(started.resetsAt) > now.getTime())
    return {
      text: t('limits.windowStarted', {
        started: clockTime(started.startedAt),
        reset: clockTime(started.resetsAt)
      }),
      error: false
    }
  const next = Math.min(...windowStarts(snapshot).map(({ at }) => at))
  if (!Number.isFinite(next)) return null
  if (next > now.getTime())
    return {
      text: t('limits.nextStart', { time: clockTime(new Date(next).toISOString()) }),
      error: false
    }
  return {
    text: t(snapshot.readFailure ? 'limits.nextStartUnreadable' : 'limits.nextStartNow'),
    error: false
  }
}

function minutes(ms: number): number {
  return ms / MINUTE_MS
}

export function cadenceText(): string {
  const retries = FAILED_READ_RETRY_MS.map(minutes)
  return t('limits.cadence', {
    read: minutes(USAGE_READ_INTERVAL_MS),
    retries: t('limits.andJoin', {
      list: retries.slice(0, -1).join(', '),
      last: retries.at(-1) ?? 0
    }),
    check: minutes(SIGN_IN_CHECK_INTERVAL_MS)
  })
}
