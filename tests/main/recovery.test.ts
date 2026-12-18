import { RECOVERY_STABLE_MS } from '../../src/main/agents/recovery-policy'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RecoveryTracker } from '../../src/main/agents/recovery'

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }))
afterEach(() => vi.useRealTimers())

function tracker(): RecoveryTracker {
  return new RecoveryTracker({ drain: vi.fn().mockResolvedValue(undefined), emit: vi.fn() })
}

it('recovers four independent interruptions after stable completed turns without operator prompts', async () => {
  const recovery = tracker()
  for (let i = 0; i < 4; i++) {
    recovery.interrupted('s')
    expect(recovery.retryInterrupted('s', () => {}, false)).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(recovery.continuationReady('s', false, false)).toBe(true)
    recovery.dispatched('s')
    recovery.completed('s')
    recovery.clear('s')
    await vi.advanceTimersByTimeAsync(RECOVERY_STABLE_MS)
  }
})

it('bounds helper crashes immediately after end_turn and keeps exhaustion until an operator prompt', async () => {
  const recovery = tracker()
  for (const delay of [1000, 3000, 9000]) {
    recovery.interrupted('s')
    expect(recovery.retryInterrupted('s', () => {}, false)).toBe(true)
    await vi.advanceTimersByTimeAsync(delay)
    recovery.dispatched('s')
    recovery.completed('s')
    recovery.clear('s')
    await vi.advanceTimersByTimeAsync(RECOVERY_STABLE_MS - 1)
  }
  recovery.interrupted('s')
  expect(recovery.retryInterrupted('s', () => {}, false)).toBe(false)
  expect(recovery.continuationReady('s', true, true)).toBe(false)
  expect(recovery.continuationReady('s', false, true)).toBe(false)
  recovery.clear('s')
  await vi.advanceTimersByTimeAsync(RECOVERY_STABLE_MS)
  recovery.interrupted('s')
  expect(recovery.retryInterrupted('s', () => {}, false)).toBe(false)
  recovery.operatorPrompt('s')
  expect(recovery.retryInterrupted('s', () => {}, false)).toBe(true)
})

it('does not count waiting without a dispatch as stable work', async () => {
  const recovery = tracker()
  for (let i = 0; i < 3; i++) {
    recovery.interrupted('s')
    expect(recovery.retryInterrupted('s', () => {}, false)).toBe(true)
    await vi.advanceTimersByTimeAsync(400_000)
    recovery.clear('s')
  }
  recovery.interrupted('s')
  expect(recovery.retryInterrupted('s', () => {}, false)).toBe(false)
})

it('batches concurrent dispatch announcements and clears retry timers', async () => {
  const emit = vi.fn()
  const recovery = new RecoveryTracker({
    emit,
    drain: async (id) => {
      recovery.announce(id, 'continue')
    }
  })
  for (const id of ['a', 'b']) recovery.begin(id, 'restart', true)
  await recovery.drainRecoveryWave(['a', 'b'])
  expect(emit).toHaveBeenCalledExactlyOnceWith({
    type: 'sessions-continued',
    reason: 'restart',
    sessionIds: ['a', 'b']
  })
  recovery.announce('a', 'continue')
  expect(emit).toHaveBeenCalledTimes(1)
  recovery.retryInterrupted('c', () => {}, false)
  recovery.clear('c')
  await vi.advanceTimersByTimeAsync(10_000)
  expect(emit).toHaveBeenCalledTimes(1)
})

it.each([RECOVERY_STABLE_MS - 1, RECOVERY_STABLE_MS])(
  'measures unfinished recovery stability from dispatch (%s ms)',
  async (duration) => {
    const recovery = tracker()
    for (const delay of [1000, 3000, 9000]) {
      recovery.interrupted('s')
      expect(recovery.retryInterrupted('s', () => {}, false)).toBe(true)
      await vi.advanceTimersByTimeAsync(delay)
      recovery.dispatched('s')
      await vi.advanceTimersByTimeAsync(duration)
    }
    recovery.interrupted('s')
    expect(recovery.retryInterrupted('s', () => {}, false)).toBe(duration >= RECOVERY_STABLE_MS)
  }
)

it('clearAll cancels every recovery timer', async () => {
  const drain = vi.fn().mockResolvedValue(undefined)
  const recovery = new RecoveryTracker({ drain, emit: vi.fn() })
  for (const id of ['a', 'b']) recovery.retryInterrupted(id, () => {}, false)
  recovery.clearAll()
  expect([...recovery.keys()]).toEqual([])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(drain).not.toHaveBeenCalled()
})

it('requires readiness, availability, and neither waiting nor exhausted', () => {
  const recovery = tracker()
  expect(recovery.continuationReady('s', false, false)).toBe(true)
  expect(recovery.continuationReady('s', true, false)).toBe(false)
  expect(recovery.continuationReady('s', false, true)).toBe(false)
  recovery.setAvailability(false, true)
  expect(recovery.continuationReady('s', false, false)).toBe(false)
  recovery.setAvailability(true, false)
  expect(recovery.continuationReady('s', false, false)).toBe(false)
  recovery.setAvailability(true, true)
  recovery.begin('s', 'sleep', false)
  expect(recovery.continuationReady('s', false, false)).toBe(false)
})

it('a long completed turn resets the budget before an immediate helper interruption', async () => {
  const recovery = tracker()
  for (let i = 0; i < 4; i++) {
    recovery.interrupted('s')
    expect(recovery.retryInterrupted('s', () => {}, false)).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    recovery.dispatched('s')
    await vi.advanceTimersByTimeAsync(RECOVERY_STABLE_MS)
    recovery.completed('s')
    recovery.clear('s')
  }
})

it('announces only the first dispatched continuation', () => {
  const emit = vi.fn()
  const recovery = new RecoveryTracker({ drain: async () => {}, emit })
  recovery.begin('s', 'process', true)
  recovery.announce('s', 'user')
  expect(emit).not.toHaveBeenCalled()
  recovery.announce('s', 'continue')
  recovery.announce('s', 'continue')
  expect(emit).toHaveBeenCalledExactlyOnceWith({
    type: 'sessions-continued',
    reason: 'process',
    sessionIds: ['s']
  })
})

it('keeps connection retries growing from 30 seconds to a five minute cap', async () => {
  const drain = vi.fn(async () => {})
  const recovery = new RecoveryTracker({ drain, emit: vi.fn() })
  for (const [index, delay] of [
    1000, 3000, 9000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000
  ].entries()) {
    recovery.interrupted('s')
    expect(recovery.retryInterrupted('s', () => {}, true)).toBe(true)
    await vi.advanceTimersByTimeAsync(delay - 1)
    expect(drain).toHaveBeenCalledTimes(index)
    await vi.advanceTimersByTimeAsync(1)
    expect(drain).toHaveBeenCalledTimes(index + 1)
    recovery.dispatched('s')
  }
  recovery.retryInterrupted('s', () => {}, true)
  recovery.clearAll()
  await vi.advanceTimersByTimeAsync(300_000)
  expect(drain).toHaveBeenCalledTimes(9)
})

it('announces restored connectivity when a restart continuation hits a connection error', () => {
  const emit = vi.fn()
  const recovery = new RecoveryTracker({ drain: async () => {}, emit })
  recovery.begin('s', 'restart', true)
  recovery.announce('s', 'continue')
  recovery.interrupted('s')
  recovery.retryInterrupted('s', () => {}, true)
  recovery.announce('s', 'continue')
  expect(emit).toHaveBeenCalledTimes(1)
  expect(recovery.confirmed('s')).toBe(true)
  expect(recovery.confirmed('s')).toBe(false)
  expect(recovery.confirmed('unknown')).toBe(false)
  expect(emit).toHaveBeenLastCalledWith({
    type: 'sessions-continued',
    reason: 'connection',
    sessionIds: ['s']
  })
  recovery.clearAll()
})
