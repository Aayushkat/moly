import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CAPTURE_TIMEOUT_MS,
  CaptureBudget,
  nextSlowness,
  PAUSE_MS
} from '../../src/main/checkpoints/capture-budget'
import { t } from '../../src/renderer/src/strings/t'

const never = (signal: AbortSignal): Promise<never> =>
  new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason as Error))
  })

async function stalled(budget: CaptureBudget, worktree: string): Promise<unknown> {
  const run = budget.run(worktree, never).catch((error: unknown) => error)
  await vi.advanceTimersByTimeAsync(CAPTURE_TIMEOUT_MS)
  return run
}

describe('nextSlowness', () => {
  it('counts a slow capture, pauses at the second in a row and forgets a fast one', () => {
    const first = nextSlowness(undefined, true, 1_000)
    expect(first).toEqual({ streak: 1, pausedUntil: 0 })
    expect(nextSlowness(first, true, 2_000)).toEqual({ streak: 0, pausedUntil: 2_000 + PAUSE_MS })
    expect(nextSlowness(first, false, 2_000)).toBeUndefined()
  })
})

describe('capture budget', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('aborts a capture that outlasts the limit and says so', async () => {
    const budget = new CaptureBudget()
    let signal: AbortSignal | undefined
    const run = budget
      .run('tree', (given) => {
        signal = given
        return never(given)
      })
      .catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(CAPTURE_TIMEOUT_MS - 1)
    expect(signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(signal?.aborted).toBe(true)
    expect(await run).toEqual(new Error(t('checkpoint.timedOut', { seconds: 5 })))
  })

  it('returns what a capture inside the limit returns and leaves nothing running', async () => {
    const budget = new CaptureBudget()
    await expect(budget.run('tree', () => Promise.resolve(7))).resolves.toBe(7)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('passes a capture failure through unchanged', async () => {
    const budget = new CaptureBudget()
    const failure = new Error('sparse')
    await expect(budget.run('tree', () => Promise.reject(failure))).rejects.toBe(failure)
  })

  it('skips a worktree for 5 minutes after two slow captures in a row, others keep going', async () => {
    const budget = new CaptureBudget()
    await stalled(budget, 'tree')
    await stalled(budget, 'tree')
    const capture = vi.fn(() => Promise.resolve('ok'))
    await expect(budget.run('tree', capture)).rejects.toThrow(
      t('checkpoint.paused', { count: 2, minutes: 5 })
    )
    expect(capture).not.toHaveBeenCalled()
    await expect(budget.run('other', capture)).resolves.toBe('ok')
    await vi.advanceTimersByTimeAsync(PAUSE_MS)
    await expect(budget.run('tree', capture)).resolves.toBe('ok')
  })

  it('a capture in time between two slow ones resets the count', async () => {
    const budget = new CaptureBudget()
    await stalled(budget, 'tree')
    await budget.run('tree', () => Promise.resolve())
    await stalled(budget, 'tree')
    await expect(budget.run('tree', () => Promise.resolve('ok'))).resolves.toBe('ok')
  })
})
