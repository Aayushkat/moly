import { afterEach, expect, it, vi } from 'vitest'
import { startSessionExpiry } from '../../src/main/session-expiry'
import {
  SESSION_EXPIRY_TICK_MS,
  sessionDeletionDate,
  deletionDaysLeft
} from '../../src/shared/sessions'

afterEach(() => vi.useRealTimers())

it('checks at startup and daily, reports failures and stops on cleanup', async () => {
  vi.useFakeTimers()
  const failure = new Error('Delete failed')
  const expire = vi.fn(async () => {}).mockRejectedValueOnce(failure)
  const report = vi.fn()
  const stop = startSessionExpiry(expire, report)
  await Promise.resolve()
  expect(expire).toHaveBeenCalledTimes(1)
  expect(report).toHaveBeenCalledWith(failure)
  await vi.advanceTimersByTimeAsync(SESSION_EXPIRY_TICK_MS - 1)
  expect(expire).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(expire).toHaveBeenCalledTimes(2)
  stop()
  await vi.advanceTimersByTimeAsync(SESSION_EXPIRY_TICK_MS)
  expect(expire).toHaveBeenCalledTimes(2)
})

it('keeps sessions exactly thirty days and counts local calendar days', () => {
  const now = new Date(2026, 10, 14, 10).getTime()
  expect(sessionDeletionDate(now)).toBe(new Date(now + 30 * SESSION_EXPIRY_TICK_MS).toISOString())
  expect(deletionDaysLeft(new Date(2026, 11, 7, 9).toISOString(), now)).toBe(23)
  expect(deletionDaysLeft(new Date(2026, 10, 15, 9).toISOString(), now)).toBe(1)
  expect(deletionDaysLeft(new Date(2026, 10, 14, 18).toISOString(), now)).toBe(0)
  expect(deletionDaysLeft(new Date(2026, 10, 13, 18).toISOString(), now)).toBe(0)
})
