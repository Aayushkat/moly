import { afterEach, expect, it, vi } from 'vitest'
import { withDeadline } from '../../src/main/deadline'

afterEach(() => vi.useRealTimers())
it('clears the timer on success, rejection, deadline and cancellation', async () => {
  vi.useFakeTimers()
  expect(await withDeadline(Promise.resolve(42), 100, 'late')).toBe(42)
  await expect(withDeadline(Promise.reject(new Error('failed')), 100, 'late')).rejects.toThrow(
    'failed'
  )
  const expired = expect(withDeadline(new Promise(() => {}), 100, 'late')).rejects.toThrow('late')
  await vi.advanceTimersByTimeAsync(100)
  await expired
  const abort = new AbortController()
  const cancelled = expect(
    withDeadline(new Promise(() => {}), 100, 'late', abort.signal)
  ).rejects.toThrow('cancelled')
  abort.abort(new Error('cancelled'))
  await cancelled
  expect(vi.getTimerCount()).toBe(0)
})
