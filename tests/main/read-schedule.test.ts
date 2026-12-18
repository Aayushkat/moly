import { expect, it } from 'vitest'
import { nextReadDelayMs } from '../../src/main/limits/read-schedule'
import { usageFailure, type UsageResult } from '../../src/main/limits/usage'

const ok: UsageResult = { ok: true, fiveHour: null, weekly: null }
const base = { intervalMs: 900_000 }

it('failed reads come back after 1, 2 and 5 minutes, then every 15', () => {
  const delays = [1, 2, 3, 4, 9].map((failures) =>
    nextReadDelayMs({ ...base, result: usageFailure('error'), failures })
  )
  expect(delays).toEqual([60_000, 120_000, 300_000, 900_000, 900_000])
})
it('a good read waits the normal interval', () => {
  expect(nextReadDelayMs({ ...base, result: ok, failures: 0 })).toBe(900_000)
  expect(nextReadDelayMs({ ...base, result: ok, failures: 0, intervalMs: 300_000 })).toBe(300_000)
})
it('a provider retry time is waited exactly', () => {
  const result = { ...usageFailure('rate-limited'), retryAfterMs: 7_000 }
  expect(nextReadDelayMs({ ...base, result, failures: 1 })).toBe(7_000)
})
it('a retry time of zero follows the backoff', () => {
  const result = { ...usageFailure('rate-limited'), retryAfterMs: 0 }
  expect(nextReadDelayMs({ ...base, result, failures: 2 })).toBe(120_000)
})
it('a refused read is read again every 15 minutes whatever the count', () => {
  expect(nextReadDelayMs({ ...base, result: usageFailure('refused'), failures: 1 })).toBe(900_000)
})
