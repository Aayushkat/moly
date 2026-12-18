import { expect, it } from 'vitest'
import {
  autoStartStatus,
  cadenceText,
  lastReadText,
  monoRuns,
  readFailureView,
  windowRows
} from '../../src/renderer/src/account-limits'
import type { LimitSnapshot } from '../../src/shared/types'

const now = new Date(2026, 10, 16, 12, 0)
const at = (day: number, hour: number, minute = 0): string =>
  new Date(2026, 10, day, hour, minute).toISOString()
const snapshot = (patch: Partial<LimitSnapshot> = {}): LimitSnapshot => ({
  accountId: 'a',
  fiveHour: { usedPct: 34, resetsAt: at(16, 17, 10) },
  weekly: { usedPct: 61, resetsAt: at(19, 9) },
  fetchedAt: at(16, 11, 58),
  source: 'oauth-usage',
  stale: false,
  ...patch
})

it('shows both limits with percent and reset, the weekly one with its day', () => {
  expect(windowRows(snapshot(), 'claude', now, false)).toEqual([
    { key: 'fiveHour', label: '5h', percent: 34, stale: false, text: '34% · resets 17:10' },
    { key: 'weekly', label: 'Week', percent: 61, stale: false, text: '61% · resets Thu 09:00' }
  ])
})

it('shows only the weekly limit for Codex', () => {
  expect(windowRows(snapshot(), 'codex', now, false).map(({ key }) => key)).toEqual(['weekly'])
})

it('says a reached limit and when it resets, and a passed reset as not started', () => {
  const reached = snapshot({ fiveHour: { usedPct: 100, resetsAt: at(16, 15, 2) } })
  expect(windowRows(reached, 'claude', now, false)[0]).toMatchObject({
    percent: 100,
    text: 'Limit reached · resets 15:02'
  })
  const passed = snapshot({ fiveHour: { usedPct: 100, resetsAt: at(16, 11, 0) } })
  expect(windowRows(passed, 'claude', now, false)[0]).toMatchObject({
    percent: 0,
    text: 'Reset at 11:00 · not started'
  })
})

it('says an unstarted 5-hour limit, a missing reading and a signed-out account', () => {
  const idle = snapshot({ fiveHour: { usedPct: 0, resetsAt: null }, weekly: null })
  expect(windowRows(idle, 'claude', now, false)).toMatchObject([
    { percent: 0, text: '0% · not started' },
    { percent: undefined, text: '—' }
  ])
  expect(windowRows(undefined, 'claude', now, false).map(({ text }) => text)).toEqual(['—', '—'])
  expect(windowRows(snapshot(), 'claude', now, true)).toMatchObject([
    { percent: undefined, text: '—' },
    { percent: undefined, text: '—' }
  ])
})

it('dates a stale reading by when it was read', () => {
  const [five] = windowRows(snapshot({ stale: true }), 'claude', now, false)
  expect(five).toMatchObject({ stale: true, text: '34% · resets 17:10 · as of 11:58' })
})

it('says when usage was last read, not for an account that never read', () => {
  expect(lastReadText(snapshot(), now)).toBe('read 2m ago')
  expect(
    lastReadText(snapshot({ fetchedAt: at(16, 11, 59) }), new Date(2026, 10, 16, 11, 59, 30))
  ).toBe('read just now')
  expect(lastReadText(undefined, now)).toBeNull()
  const neverRead = snapshot({ fiveHour: null, weekly: null, readFailure: 'error' })
  expect(lastReadText(neverRead, now)).toBeNull()
})

it('says why a read failed, when Moly tries again, and whether Retry helps', () => {
  const failed = snapshot({ readFailure: 'refused', nextReadAt: at(16, 12, 2) })
  expect(readFailureView(failed, now)).toEqual({
    text: 'Usage unavailable. The provider refused this request. Next try in 2 min.',
    retry: true,
    signIn: false
  })
  expect(readFailureView({ ...failed, nextReadAt: at(16, 11, 59) }, now)?.text).toBe(
    'Usage unavailable. The provider refused this request. Trying now.'
  )
  expect(readFailureView({ ...failed, nextReadAt: at(16, 13, 0) }, now)?.text).toContain(
    'Next try in 1h'
  )
  expect(readFailureView({ ...failed, nextReadAt: undefined }, now)?.text).toBe(
    'Usage unavailable. The provider refused this request.'
  )
  expect(readFailureView(snapshot(), now)).toBeNull()
  expect(readFailureView(undefined, now)).toBeNull()
})

it('offers a sign-in only when the provider rejected the account', () => {
  expect(readFailureView(snapshot({ readFailure: 'unauthorized' }), now)).toEqual({
    text: 'Usage unavailable. Please sign in again.',
    retry: true,
    signIn: true
  })
  for (const readFailure of [
    'expired',
    'refused',
    'rate-limited',
    'no-token',
    'error',
    'probeTimeout',
    'terminationFailed'
  ] as const)
    expect(readFailureView(snapshot({ readFailure }), now)?.signIn).toBe(false)
})

it('offers no Retry when the read process could not be stopped', () => {
  expect(readFailureView(snapshot({ readFailure: 'terminationFailed' }), now)?.retry).toBe(false)
})

it('describes the auto-start: started, next start, and waiting for usage to be readable', () => {
  const started = snapshot({ windowStart: { startedAt: at(16, 12, 10), resetsAt: at(16, 17, 10) } })
  expect(autoStartStatus(started, now)).toEqual({
    text: 'Started 12:10 · resets 17:10',
    error: false
  })
  expect(autoStartStatus(snapshot(), now)).toEqual({ text: 'Next start 17:10', error: false })
  const reset = snapshot({ fiveHour: { usedPct: 0, resetsAt: null } })
  expect(autoStartStatus(reset, now)).toEqual({ text: 'Next start now', error: false })
  expect(autoStartStatus({ ...reset, readFailure: 'error' }, now)).toEqual({
    text: 'Next start when usage can be read',
    error: false
  })
  expect(autoStartStatus(undefined, now)).toBeNull()
})

it('keeps a start error as an error', () => {
  const failed = snapshot({ windowStart: { error: 'Model discovery failed' } })
  expect(autoStartStatus(failed, now)).toEqual({ text: 'Model discovery failed', error: true })
})

it('says how often usage is read and sign-in is checked', () => {
  expect(cadenceText()).toBe(
    'Usage is read every 15 min; after a failed read, again in 1, 2 and 5 min, then every 15 min. Sign-in is checked every 15 min.'
  )
})

it('sets only percents and times apart as numbers', () => {
  expect(monoRuns('71% · resets Wed 04:13 · as of 21:38')).toEqual([
    { text: '71%', mono: true },
    { text: ' · resets ', mono: false },
    { text: 'Wed 04:13', mono: true },
    { text: ' · as of ', mono: false },
    { text: '21:38', mono: true }
  ])
  expect(monoRuns('—')).toEqual([{ text: '—', mono: false }])
})
