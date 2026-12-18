import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WindowStarter } from '../../src/main/limits/window-starter'
import { t } from '../../src/renderer/src/strings/t'
import type { AiAccount, LimitSnapshot, WindowStartStatus } from '../../src/shared/types'

const account: AiAccount = {
  id: 'a',
  vendor: 'claude',
  label: 'A',
  configDir: '/a',
  email: null,
  createdAt: '',
  startWindow: true
}
let accounts: AiAccount[]
let snapshot: LimitSnapshot
let starter: WindowStarter
const send = vi.fn<(account: AiAccount, signal: AbortSignal) => Promise<void>>()
const refresh = vi.fn(async () => snapshot)
const status = vi.fn<(id: string, value: WindowStartStatus | undefined) => void>()
let running = false
let frozen = false
const reset = (): string => new Date(Date.now() + 18_000_000).toISOString()
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-14T06:02:00Z'))
  accounts = [{ ...account }]
  snapshot = {
    accountId: 'a',
    fiveHour: null,
    weekly: null,
    fetchedAt: new Date().toISOString(),
    source: 'oauth-usage',
    stale: false
  }
  send.mockReset().mockResolvedValue(undefined)
  refresh.mockReset().mockImplementation(async () => snapshot)
  status.mockClear()
  running = false
  frozen = false
  starter = new WindowStarter({
    now: () => Date.now(),
    interval: () => 900_000,
    accounts: () => accounts,
    refresh,
    healthy: () => true,
    running: () => running,
    frozen: () => frozen,
    send,
    status
  })
})
afterEach(async () => {
  await starter.stop()
  vi.useRealTimers()
})
const advance = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
function starts(): void {
  send.mockImplementation(async () => {
    snapshot = { ...snapshot, fiveHour: { usedPct: 0, resetsAt: reset() } }
  })
}
it('starts an unstarted Claude window and verifies a future reset even when usage rounds to zero', async () => {
  starts()
  starter.reconcile()
  await advance()
  expect(send).toHaveBeenCalledTimes(1)
  expect(refresh).toHaveBeenCalledTimes(2)
  expect(status).toHaveBeenLastCalledWith('a', {
    startedAt: '2026-11-14T06:02:00.000Z',
    resetsAt: reset()
  })
  await advance(17_999_999)
  expect(send).toHaveBeenCalledTimes(1)
  await advance(1)
  expect(send).toHaveBeenCalledTimes(2)
})
it('starts no window for a Codex account, which has a weekly limit only', async () => {
  accounts[0] = { ...account, vendor: 'codex' }
  starts()
  starter.reconcile()
  await advance()
  expect(send).not.toHaveBeenCalled()
})
it('starts no window while the account is frozen and starts it once unfrozen', async () => {
  starts()
  frozen = true
  starter.reconcile()
  await advance()
  expect(send).not.toHaveBeenCalled()
  frozen = false
  await advance(900_000)
  expect(send).toHaveBeenCalledTimes(1)
})
it('retries after one minute at most three times then shows an error', async () => {
  starter.reconcile()
  await advance()
  await advance(59_999)
  expect(send).toHaveBeenCalledTimes(1)
  await advance(120_001)
  expect(send).toHaveBeenCalledTimes(4)
  expect(status).toHaveBeenLastCalledWith('a', {
    error: t('limits.windowStartFailed')
  })
  starter.reconcile()
  await advance(3_600_000)
  expect(send).toHaveBeenCalledTimes(4)
})
it.each(['launch', 'wake'])('catches overdue windows on %s', async (event) => {
  snapshot.fiveHour = { usedPct: 10, resetsAt: reset() }
  starts()
  if (event === 'wake') {
    starter.reconcile()
    await advance()
    expect(send).not.toHaveBeenCalled()
  }
  vi.setSystemTime(Date.now() + 18_000_001)
  if (event === 'wake') starter.wake()
  else starter.reconcile()
  await advance()
  expect(send).toHaveBeenCalledTimes(1)
})
it('sends nothing for a running window or an account in use', async () => {
  running = true
  starter.reconcile()
  await advance()
  expect(send).not.toHaveBeenCalled()
  running = false
  snapshot.fiveHour = { usedPct: 0, resetsAt: reset() }
  await advance(60_000)
  expect(send).not.toHaveBeenCalled()
})
it('rechecks usage before retry and skips a window started by normal activity', async () => {
  starter.reconcile()
  await advance()
  snapshot.fiveHour = { usedPct: 1, resetsAt: reset() }
  await advance(60_000)
  expect(send).toHaveBeenCalledTimes(1)
})
it('does not send on failed or stale usage reads', async () => {
  snapshot.stale = true
  starter.reconcile()
  await advance(180_000)
  expect(send).not.toHaveBeenCalled()
})
it('cancels work on removal and shutdown', async () => {
  let signal: AbortSignal | undefined
  send.mockImplementation(async (_account, abort) => {
    signal = abort
    await new Promise<void>((resolve) =>
      abort.addEventListener('abort', () => resolve(), { once: true })
    )
  })
  starter.reconcile()
  await advance()
  accounts = []
  starter.reconcile()
  expect(signal?.aborted).toBe(true)
  await starter.stop()
  expect(vi.getTimerCount()).toBe(0)
})
it('disabled accounts never send', async () => {
  accounts = [{ ...account, startWindow: false }]
  starter.reconcile()
  await advance(86_400_000)
  expect(send).not.toHaveBeenCalled()
})

it('starts an expired weekly window even when the five-hour window still has time', async () => {
  snapshot.fiveHour = { usedPct: 1, resetsAt: reset() }
  snapshot.weekly = { usedPct: 20, resetsAt: new Date(Date.now() - 1).toISOString() }
  send.mockImplementation(async () => {
    snapshot.weekly = { usedPct: 0, resetsAt: new Date(Date.now() + 604_800_000).toISOString() }
  })
  starter.reconcile()
  await advance()
  expect(send).toHaveBeenCalledOnce()
  expect(status).toHaveBeenLastCalledWith('a', {
    startedAt: new Date().toISOString(),
    resetsAt: reset()
  })
})

it('does not overlap sends while a previous attempt is pending and aborts on opt-out', async () => {
  const pending = Promise.withResolvers<void>()
  send.mockImplementation(() => pending.promise)
  starter.reconcile()
  await advance()
  starter.wake()
  starter.reconcile()
  await advance(120_000)
  expect(send).toHaveBeenCalledOnce()
  accounts[0].startWindow = false
  starter.reconcile()
  expect(send.mock.calls[0][1].aborted).toBe(true)
  pending.resolve()
  await advance()
  expect(vi.getTimerCount()).toBe(0)
})

it('does not treat positive usage with an unknown reset as an unstarted window', async () => {
  snapshot.fiveHour = { usedPct: 20, resetsAt: null }
  starter.reconcile()
  await advance(120_000)
  expect(send).not.toHaveBeenCalled()
})

it('waits for cancelled work to finish before honoring a new opt-in', async () => {
  const pending = Promise.withResolvers<void>()
  send.mockImplementationOnce(() => pending.promise)
  starter.reconcile()
  await advance()
  accounts[0].startWindow = false
  starter.reconcile()
  accounts[0].startWindow = true
  starter.reconcile()
  await advance()
  expect(send).toHaveBeenCalledOnce()
  pending.resolve()
  await advance()
  expect(send).toHaveBeenCalledTimes(2)
})

it.each(['stale', 'throw'] as const)(
  'failed %s reads before a send leave all four attempts available',
  async (failure) => {
    if (failure === 'stale') snapshot.stale = true
    else refresh.mockRejectedValue(new Error('Read failed'))
    starter.reconcile()
    await advance(4 * 900_000)
    expect(send).not.toHaveBeenCalled()
    expect(status).not.toHaveBeenCalled()
    snapshot.stale = false
    refresh.mockImplementation(async () => snapshot)
    await advance(900_000)
    await advance(180_000)
    expect(send).toHaveBeenCalledTimes(4)
    expect(status).toHaveBeenLastCalledWith('a', { error: expect.any(String) })
  }
)

it.each(['running', 'unknown reset'] as const)(
  'rechecks %s only at the account poll interval',
  async (reason) => {
    running = reason === 'running'
    if (!running) snapshot.fiveHour = { usedPct: 20, resetsAt: null }
    starter.reconcile()
    await advance()
    expect(refresh).toHaveBeenCalledTimes(1)
    await advance(899_999)
    expect(refresh).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(send).not.toHaveBeenCalled()
  }
)

it('preserves the send failure message', async () => {
  send.mockRejectedValue(new Error('No low-cost model is available for this account.'))
  starter.reconcile()
  await advance(180_000)
  expect(status).toHaveBeenLastCalledWith('a', {
    error: 'No low-cost model is available for this account.'
  })
})

it('uses the injected clock for due checks, verification, timestamps and scheduling', async () => {
  await starter.stop()
  const now = Date.parse('2030-01-01T01:00:00Z')
  snapshot.fiveHour = { usedPct: 10, resetsAt: new Date(now - 1).toISOString() }
  starter = new WindowStarter({
    now: () => now,
    interval: () => 900_000,
    accounts: () => accounts,
    refresh,
    healthy: () => true,
    frozen: () => false,
    running: () => false,
    status,
    send: async () => {
      snapshot.fiveHour = { usedPct: 0, resetsAt: new Date(now + 120_000).toISOString() }
    }
  })
  starter.reconcile()
  await advance()
  expect(status).toHaveBeenLastCalledWith('a', {
    startedAt: new Date(now).toISOString(),
    resetsAt: new Date(now + 120_000).toISOString()
  })
  refresh.mockClear()
  await advance(119_999)
  expect(refresh).not.toHaveBeenCalled()
  await advance(1)
  expect(refresh).toHaveBeenCalledOnce()
})

it('shutdown awaits pending cleanup even after the account is removed', async () => {
  const pending = Promise.withResolvers<void>()
  send.mockImplementation(() => pending.promise)
  starter.reconcile()
  await advance()
  accounts = []
  starter.reconcile()
  const stopped = vi.fn()
  const stopping = starter.stop().then(stopped)
  await Promise.resolve()
  expect(stopped).not.toHaveBeenCalled()
  pending.resolve()
  await stopping
  expect(stopped).toHaveBeenCalledOnce()
})
