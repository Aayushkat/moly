import { defaultLimitId } from '../../src/shared/types'
import { remainingPct } from '../../src/shared/start-accounts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ProcessGroupTerminationError } from '../../src/main/agents/process-group'
import { sessionOf } from '../fixtures/session'
import type { Session } from '../../src/shared/types'
import { StateStore } from '../../src/main/store'
import { LimitService, limitTargets } from '../../src/main/limits/limit-service'
import { classifyTurnError, parseClaudeRateLimit } from '../../src/main/limits/live-event'
import { usageFailure, type UsageResult } from '../../src/main/limits/usage'

let root: string
let store: StateStore
let service: LimitService
const ok: UsageResult = { ok: true, fiveHour: { usedPct: 37, resetsAt: null }, weekly: null }
const readClaude = vi.fn<(target: { id: string }) => Promise<UsageResult>>()
const readCodex = vi.fn<(target: { id: string }) => Promise<UsageResult>>()
const emit = vi.fn()
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-09T00:00:00Z'))
  root = mkdtempSync(join(tmpdir(), 'limits-'))
  store = new StateStore(join(root, 'state.json'))
  store.update((s) => {
    s.aiAccounts = ['a', 'b', 'c'].map((id) => ({
      id,
      vendor: id === 'c' ? 'codex' : 'claude',
      label: id,
      configDir: `/${id}`,
      email: null,
      createdAt: new Date().toISOString()
    }))
  })
  readClaude.mockReset().mockResolvedValue(ok)
  readCodex.mockReset().mockResolvedValue(ok)
  emit.mockReset()
  service = new LimitService({ store, emit, readClaude, readCodex })
})
afterEach(async () => {
  await service.stop().catch((error: unknown) => {
    expect(error).toBeInstanceOf(ProcessGroupTerminationError)
  })
  vi.useRealTimers()
  await store.flush().catch(() => undefined)
  rmSync(root, { recursive: true, force: true })
})
const advance = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

it('reads all targets staggered at startup and every 15 minutes, Codex every 5 while running', async () => {
  service.start()
  await advance(0)
  expect(readClaude.mock.calls.map(([t]) => t.id)).toEqual(['a'])
  await advance(10_000)
  expect(readClaude).toHaveBeenCalledTimes(2)
  expect(readCodex).toHaveBeenCalledTimes(1)
  service.setRunning('c', true)
  await advance(300_000)
  expect(readCodex).toHaveBeenCalledTimes(2)
  await advance(600_000)
  expect(readClaude).toHaveBeenCalledTimes(4)
  expect(readCodex).toHaveBeenCalledTimes(4)
  service.stop()
  await advance(900_000)
  expect(readClaude).toHaveBeenCalledTimes(4)
})
it('429 delays reads for retryAfterMs, including running changes and automatic refreshes', async () => {
  readCodex.mockResolvedValueOnce({ ...usageFailure('rate-limited'), retryAfterMs: 1_800_000 })
  service.start()
  await advance(10_000)
  service.setRunning('c', true)
  await service.refresh('c', { maxAgeMs: 0 })
  await advance(1_799_999)
  expect(readCodex).toHaveBeenCalledTimes(1)
  await advance(1)
  expect(readCodex).toHaveBeenCalledTimes(2)
})
it.each(['unauthorized', 'error', 'no-token'] as const)(
  '%s retains stale windows and emits',
  async (kind) => {
    await service.refresh('a')
    readClaude.mockResolvedValue(usageFailure(kind))
    emit.mockClear()
    await service.refresh('a')
    expect(service.snapshot('a')).toMatchObject({ fiveHour: { usedPct: 37 }, stale: true })
    expect(emit).toHaveBeenCalledTimes(1)
  }
)
it('one refusal keeps the last reading as of its read and reads that account again every 15 minutes; live readings still work', async () => {
  await service.refresh('a')
  readClaude.mockImplementation(async ({ id }) => (id === 'a' ? usageFailure('refused') : ok))
  service.start()
  await advance(10_000)
  expect(service.snapshot('a')).toMatchObject({ fiveHour: { usedPct: 37 }, stale: true })
  await advance(900_000)
  expect(readClaude.mock.calls.filter(([t]) => t.id === 'a')).toHaveLength(3)
  expect(readClaude.mock.calls.filter(([t]) => t.id === 'b')).toHaveLength(2)
  service.observeLiveEvent('a', {
    '_claude/rateLimit': {
      status: 'allowed',
      rateLimitType: 'five_hour',
      unifiedWindows: { five_hour: { utilization: 0.5, status: 'allowed' } }
    }
  })
  expect(service.snapshot('a')).toMatchObject({ source: 'live-event', fiveHour: { usedPct: 50 } })
  expect(service.usageSlowed()).toBe(false)
})
it.each([false, true])(
  'tripwire slows Claude reads to hourly and emits once on trip (clientNotAllowed=%s)',
  async (clientNotAllowed) => {
    await service.refresh('a')
    await service.refresh('b')
    readClaude.mockResolvedValue({ ...usageFailure('refused'), clientNotAllowed })
    await service.refresh('a')
    if (!clientNotAllowed) {
      emit.mockClear()
      await service.refresh('b')
    } else expect(service.usageSlowed()).toBe(true)
    for (const id of ['a', 'b'])
      expect(service.snapshot(id)).toMatchObject({ fiveHour: { usedPct: 37 }, stale: true })
    if (!clientNotAllowed) expect(emit).toHaveBeenCalledTimes(1)
    const calls = readClaude.mock.calls.length
    service.start()
    await advance(0)
    await advance(3_599_999)
    expect(readClaude).toHaveBeenCalledTimes(calls)
    expect(service.usageSlowed()).toBe(true)
    await service.refresh('a')
    expect(readClaude).toHaveBeenCalledTimes(calls)
    readClaude.mockResolvedValue(ok)
    await advance(1)
    expect(readClaude.mock.calls.length).toBeGreaterThan(calls)
    expect(service.usageSlowed()).toBe(false)
  }
)
it('a manual read works while slowed, and a good read returns every Claude account to its schedule', async () => {
  readClaude.mockResolvedValue({ ...usageFailure('refused'), clientNotAllowed: true })
  await service.refresh('a')
  await service.refresh('b', { manual: true })
  service.start()
  expect(service.usageSlowed()).toBe(true)
  readClaude.mockResolvedValue(ok)
  await service.refresh('a', { manual: true })
  expect(service.usageSlowed()).toBe(false)
  expect(service.snapshot('a')).toMatchObject({ source: 'oauth-usage' })
  const reads = (): number => readClaude.mock.calls.filter(([t]) => t.id === 'b').length
  expect(reads()).toBe(1)
  await advance(899_999)
  expect(reads()).toBe(1)
  await advance(1)
  expect(reads()).toBe(2)
})
it('keeps the per-model weekly readings of a usage read through live events until the next read', async () => {
  const weeklyModels = [{ family: 'opus' as const, usedPct: 40, resetsAt: null }]
  readClaude.mockResolvedValue({ ...ok, weeklyModels })
  await service.refresh('a', { manual: true })
  expect(service.snapshot('a')).toMatchObject({ weeklyModels })
  service.observeLiveEvent('a', {
    '_claude/rateLimit': {
      status: 'allowed',
      rateLimitType: 'seven_day',
      unifiedWindows: { seven_day: { utilization: 0.2, status: 'allowed' } }
    }
  })
  expect(service.snapshot('a')).toMatchObject({ weeklyModels })
  readClaude.mockResolvedValue(ok)
  await service.refresh('a', { manual: true })
  expect(service.snapshot('a')?.weeklyModels).toBeUndefined()
})

it('a model hit holds and fills only that family, never the five-hour window', async () => {
  const exhausted = vi.fn()
  service.onExhausted(exhausted)
  await service.refresh('a')
  const reset = new Date(Date.now() + 600_000).toISOString()
  service.markExhausted('a', reset, { family: 'opus' })
  expect(service.snapshot('a')).toMatchObject({
    fiveHour: ok.fiveHour,
    weeklyModels: [{ family: 'opus', usedPct: 100, resetsAt: reset }]
  })
  expect(service.exhaustedUntil('a')).toBeNull()
  expect(service.exhaustedUntil('a', 'sonnet')).toBeNull()
  expect(service.exhaustedUntil('a', 'opus')).toBe(Date.parse(reset))
  expect(exhausted).toHaveBeenCalledWith('a', 'opus')
  expect(exhausted).not.toHaveBeenCalledWith('a', null)
})
it('a rejected live model limit fills that family and keeps it through an older read', async () => {
  const pending = Promise.withResolvers<UsageResult>()
  readClaude.mockReturnValue(pending.promise)
  const refreshing = service.refresh('a')
  service.observeLiveEvent('a', {
    '_claude/rateLimit': {
      status: 'rejected',
      rateLimitType: 'seven_day_opus',
      resetsAt: Date.parse('2030-01-01T00:00:00Z') / 1000
    }
  })
  const opus = { family: 'opus' as const, usedPct: 100, resetsAt: '2030-01-01T00:00:00.000Z' }
  const sonnet = { family: 'sonnet' as const, usedPct: 30, resetsAt: null }
  pending.resolve({ ...ok, weeklyModels: [{ ...opus, usedPct: 60, resetsAt: null }, sonnet] })
  await refreshing
  expect(service.snapshot('a')).toMatchObject({
    fiveHour: ok.fiveHour,
    weeklyModels: [opus, sonnet],
    source: 'live-event'
  })
})
it('a model hit survives a restart through its paused session', () => {
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  store.update((s) => {
    const session = hitSession('s1', 'a', reset, null)
    if (session.limitHit) session.limitHit.family = 'opus'
    s.sessions.push(session)
  })
  service.start()
  expect(service.exhaustedUntil('a')).toBeNull()
  expect(service.exhaustedUntil('a', 'opus')).toBe(Date.parse(reset))
  expect(service.snapshot('a')).toMatchObject({
    fiveHour: null,
    weeklyModels: [{ family: 'opus', usedPct: 100, resetsAt: reset }]
  })
})

it('live warning gives 98.5%, preserves the other window, and coalesces refreshes', async () => {
  const pending = Promise.withResolvers<UsageResult>()
  readClaude.mockReturnValue(pending.promise)
  service.observeLiveEvent('a', {
    '_claude/rateLimit': {
      status: 'allowed',
      rateLimitType: 'seven_day',
      unifiedWindows: { seven_day: { utilization: 0.2, status: 'allowed' } }
    }
  })
  const warning = {
    '_claude/rateLimit': {
      status: 'allowed_warning',
      unifiedWindows: {
        five_hour: { utilization: 0.985, resetsAt: 1762610400, status: 'allowed_warning' }
      },
      rateLimitType: 'five_hour',
      resetsAt: 1762610400
    }
  }
  service.observeLiveEvent('a', warning)
  service.observeLiveEvent('a', warning)
  expect(service.snapshot('a')).toMatchObject({
    source: 'live-event',
    fiveHour: { usedPct: 98.5 },
    weekly: { usedPct: 20 }
  })
  expect(readClaude).toHaveBeenCalledTimes(1)
  expect(service.lastLive('a')).toMatchObject({ status: 'allowed_warning' })
  pending.resolve({
    ok: true,
    fiveHour: { usedPct: 90, resetsAt: null },
    weekly: { usedPct: 30, resetsAt: null }
  })
  await advance(0)
  expect(service.snapshot('a')).toMatchObject({
    fiveHour: { usedPct: 98.5 },
    weekly: { usedPct: 30 }
  })
  service.observeLiveEvent('a', warning)
  expect(readClaude).toHaveBeenCalledTimes(1)
})
it('parses known windows, resets and rejects unrelated metadata', () => {
  expect(parseClaudeRateLimit({ '_claude/rateLimit': { unrelated: true } })).toBeNull()
  expect(parseClaudeRateLimit({ status: 'allowed' })).toBeNull()
  expect(
    parseClaudeRateLimit({
      '_claude/rateLimit': {
        status: 'allowed',
        unifiedWindows: { five_hour: { utilization: 0.4, resetsAt: 'garbage', status: 'allowed' } },
        rateLimitType: 'five_hour',
        resetsAt: 'garbage'
      }
    })
  ).toMatchObject({ windows: { fiveHour: { usedPct: 40, resetsAt: null } }, resetsAt: null })
  expect(
    parseClaudeRateLimit({
      '_claude/rateLimit': {
        status: 'rejected',
        rateLimitType: 'seven_day',
        resetsAt: 1762610400000
      }
    })
  ).toMatchObject({
    window: 'weekly',
    windows: { weekly: { usedPct: 100, resetsAt: new Date(1762610400000).toISOString() } },
    resetsAt: new Date(1762610400000).toISOString()
  })
})
it.each([
  ['claude', { data: { errorKind: 'rate_limit' } }, 'exhausted'],
  ['claude', { data: { errorKind: 'authentication_failed' } }, 'auth'],
  ['codex', { data: { codexErrorInfo: 'usageLimitExceeded' } }, 'exhausted'],
  ['codex', { data: { codexErrorInfo: 'unauthorized' } }, 'auth'],
  ['claude', new Error('rate limit'), 'other']
] as const)('classifies %s structured errors', (agent, error, expected) => {
  expect(classifyTurnError(agent, error)).toBe(expected)
})
it('a Grok account is never a limit target', () => {
  store.update((s) => {
    s.aiAccounts.push({
      id: 'g',
      vendor: 'grok',
      label: 'g',
      configDir: '/g',
      email: null,
      createdAt: new Date().toISOString()
    })
  })
  expect(limitTargets(store.get()).map((t) => t.id)).toEqual(['a', 'b', 'c'])
})
it('a Grok account is not a limit target: readCodex and readClaude are never called for it', async () => {
  store.update((s) => {
    s.aiAccounts.push({
      id: 'g',
      vendor: 'grok',
      label: 'g',
      configDir: '/g',
      email: null,
      createdAt: new Date().toISOString()
    })
    s.sessions.push(sessionOf('gs', { agent: 'grok', accountId: 'g' }))
  })
  service.start()
  await advance(600_000)
  expect(await service.refresh('g', { manual: true })).toBeNull()
  service.markExhausted('g', null)
  expect(service.exhaustedUntil('g')).not.toBeNull()
  expect(readClaude.mock.calls.map(([t]) => t.id)).not.toContain('g')
  expect(readCodex.mock.calls.map(([t]) => t.id)).not.toContain('g')
})
it('a Grok limit error shows the account as reached until the reset, then clears it', async () => {
  store.update((s) => {
    s.aiAccounts.push({
      id: 'g',
      vendor: 'grok',
      label: 'g',
      configDir: '/g',
      email: null,
      createdAt: new Date().toISOString()
    })
  })
  const reset = new Date(Date.now() + 600_000).toISOString()
  service.markExhausted('g', reset)
  expect(service.snapshot('g')).toMatchObject({ fiveHour: { usedPct: 100, resetsAt: reset } })
  await advance(600_000)
  expect(service.snapshot('g')).toBeNull()
  expect(emit).toHaveBeenLastCalledWith({ type: 'limits', snapshots: [] })
})
it('removing a Grok account clears its reached reading and reset timer', async () => {
  store.update((s) => {
    s.aiAccounts.push({
      id: 'g',
      vendor: 'grok',
      label: 'g',
      configDir: '/g',
      email: null,
      createdAt: new Date().toISOString()
    })
  })
  service.markExhausted('g', new Date(Date.now() + 600_000).toISOString())
  store.update((s) => {
    s.aiAccounts = s.aiAccounts.filter((account) => account.id !== 'g')
  })
  service.start()
  expect(service.snapshot('g')).toBeNull()
  expect(service.exhaustedUntil('g')).toBeNull()
  await advance(600_000)
  expect(emit).not.toHaveBeenLastCalledWith({ type: 'limits', snapshots: [] })
})
function addGrok(): void {
  store.update((s) => {
    s.aiAccounts.push({
      id: 'g',
      vendor: 'grok',
      label: 'g',
      configDir: '/g',
      email: null,
      createdAt: new Date().toISOString()
    })
  })
}
it('a Grok reached state survives a restart until its reset', async () => {
  addGrok()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  store.update((s) => {
    s.sessions.push(
      sessionOf('gs', {
        agent: 'grok',
        accountId: 'g',
        limitHit: {
          limitId: 'g',
          at: '2030-01-01T00:00:00.000Z',
          window: null,
          resetsAt: reset,
          estimated: true,
          kind: 'exhausted',
          error: 'Usage limit reached'
        }
      })
    )
  })
  service.start()
  expect(service.snapshot('g')).toMatchObject({ fiveHour: { usedPct: 100, resetsAt: reset } })
  expect(service.exhaustedUntil('g')).toBe(Date.parse(reset))
  await advance(3_600_000)
  expect(service.snapshot('g')).toBeNull()
})
it('a Grok reset further away than a timer can wait does not clear the state early', async () => {
  addGrok()
  const days = 40 * 86_400_000
  service.markExhausted('g', new Date(Date.now() + days).toISOString())
  await advance(days - 1000)
  expect(service.snapshot('g')).not.toBeNull()
  await advance(1000)
  expect(service.snapshot('g')).toBeNull()
})
it('adds defaults only for resolved project identities', () => {
  expect(limitTargets(store.get()).map((t) => t.id)).toEqual(['a', 'b', 'c'])
  store.update((s) => {
    const space = s.spaces[0]
    space.identity.claudeAccountIds = []
    space.identity.codexAccountIds = ['c']
    s.projects.push({
      id: 'p',
      spaceId: space.id,
      name: 'p',
      slug: 'p',
      repoPath: '/p',
      secrets: [],
      overrides: { claudeAccountIds: [] }
    })
  })
  expect(limitTargets(store.get()).map((t) => t.id)).toEqual(['a', 'b', 'c', 'default:claude'])
})
it('remaining ignores reset windows; exhausted marking expires at reset or in one hour', async () => {
  await service.refresh('a')
  const reset = new Date(Date.now() + 10_000).toISOString()
  service.markExhausted('a', reset, { window: 'fiveHour' })
  expect(service.exhaustedUntil('a')).toBe(Date.parse(reset))
  expect(remainingPct(service.snapshot('a'), Date.now())).toBe(0)
  await advance(10_000)
  expect(service.exhaustedUntil('a')).toBeNull()
  expect(remainingPct(service.snapshot('a'), Date.now())).toBeNull()
  expect(remainingPct(null, Date.now())).toBeNull()
  service.markExhausted('a', null)
  expect(service.exhaustedUntil('a')).toBe(Date.now() + 3_600_000)
})
it('stop suppresses late results and timers from in-flight reads', async () => {
  const pending = Promise.withResolvers<UsageResult>()
  readClaude.mockReturnValue(pending.promise)
  service.start()
  await advance(0)
  service.stop()
  pending.resolve(ok)
  await advance(3_600_000)
  expect(emit).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('a hit on an unknown window holds the account without writing a guessed window', async () => {
  const exhausted = vi.fn()
  service.onExhausted(exhausted)
  const reading = { usedPct: 20, resetsAt: null }
  readClaude.mockResolvedValue({ ok: true, fiveHour: reading, weekly: reading })
  await service.refresh('a')
  service.markExhausted('a', null)
  expect(service.snapshot('a')).toMatchObject({ fiveHour: reading, weekly: reading })
  expect(service.exhaustedUntil('a')).toBe(Date.now() + 3_600_000)
  expect(exhausted).toHaveBeenCalledWith('a', null)
})
it('a tripwire discards an in-flight automatic result without emitting again', async () => {
  const pending = Promise.withResolvers<UsageResult>()
  readClaude.mockImplementation(({ id }) =>
    id === 'a'
      ? pending.promise
      : Promise.resolve({ ...usageFailure('refused'), clientNotAllowed: true })
  )
  service.start()
  await advance(5_000)
  expect(service.usageSlowed()).toBe(true)
  emit.mockClear()
  pending.resolve(ok)
  await advance(0)
  expect(service.snapshot('a')).toBeNull()
  expect(emit).not.toHaveBeenCalled()
})
it('refusals outside a 15-minute round do not trip the global stop', async () => {
  readClaude.mockResolvedValue(usageFailure('refused'))
  await service.refresh('a')
  await advance(900_000)
  await service.refresh('b')
  expect(service.usageSlowed()).toBe(false)
})
it('a short Retry-After is honored exactly and a missing one follows the failure backoff', async () => {
  readClaude
    .mockResolvedValueOnce({ ...usageFailure('rate-limited'), retryAfterMs: 30_000 })
    .mockResolvedValueOnce(usageFailure('rate-limited'))
  store.update((s) => {
    s.aiAccounts = s.aiAccounts.filter((a) => a.id === 'a')
  })
  service.start()
  await advance(0)
  await advance(29_999)
  expect(readClaude).toHaveBeenCalledTimes(1)
  await advance(1)
  expect(readClaude).toHaveBeenCalledTimes(2)
  await advance(119_999)
  expect(readClaude).toHaveBeenCalledTimes(2)
  await advance(1)
  expect(readClaude).toHaveBeenCalledTimes(3)
})
it('failed reads retry after 1, 2 and 5 minutes then every 15, and a good read resets the sequence', async () => {
  store.update((s) => {
    s.aiAccounts = s.aiAccounts.filter((a) => a.id === 'a')
  })
  readClaude.mockResolvedValue(usageFailure('error'))
  service.start()
  await advance(0)
  let calls = 1
  for (const wait of [60_000, 120_000, 300_000, 900_000, 900_000]) {
    await advance(wait - 1)
    expect(readClaude).toHaveBeenCalledTimes(calls)
    await advance(1)
    expect(readClaude).toHaveBeenCalledTimes(++calls)
  }
  readClaude.mockResolvedValueOnce(ok).mockResolvedValue(usageFailure('error'))
  await advance(900_000)
  await advance(899_999)
  expect(readClaude).toHaveBeenCalledTimes(calls + 1)
  await advance(1)
  expect(readClaude).toHaveBeenCalledTimes(calls + 2)
  await advance(59_999)
  expect(readClaude).toHaveBeenCalledTimes(calls + 2)
  await advance(1)
  expect(readClaude).toHaveBeenCalledTimes(calls + 3)
})
it('a manual Retry reads at once during a backoff', async () => {
  readClaude.mockResolvedValueOnce(usageFailure('error')).mockResolvedValue(ok)
  await service.refresh('a')
  await service.refresh('a')
  expect(readClaude).toHaveBeenCalledTimes(1)
  await service.refresh('a', { manual: true })
  expect(readClaude).toHaveBeenCalledTimes(2)
  expect(service.failure('a')).toBeNull()
})
it('the snapshot says why the last read failed and when the next read is due', async () => {
  await service.refresh('a')
  expect(service.snapshot('a')).toMatchObject({
    nextReadAt: new Date(Date.now() + 900_000).toISOString()
  })
  expect(service.snapshot('a')?.readFailure).toBeUndefined()
  readClaude.mockResolvedValue(usageFailure('no-token'))
  await service.refresh('a')
  expect(service.snapshot('a')).toMatchObject({
    readFailure: 'no-token',
    nextReadAt: new Date(Date.now() + 60_000).toISOString()
  })
  expect(service.all().find((s) => s.accountId === 'a')?.readFailure).toBe('no-token')
})
it('an account that never read successfully still reports why and when it tries again', async () => {
  readClaude.mockResolvedValue(usageFailure('refused'))
  await service.refresh('a')
  expect(service.snapshot('a')).toBeNull()
  expect(service.all().find((s) => s.accountId === 'a')).toEqual({
    accountId: 'a',
    fiveHour: null,
    weekly: null,
    fetchedAt: new Date().toISOString(),
    source: 'oauth-usage',
    stale: false,
    readFailure: 'refused',
    nextReadAt: new Date(Date.now() + 900_000).toISOString()
  })
  readClaude.mockResolvedValue(ok)
  await service.refresh('a', { manual: true })
  expect(service.all().find((s) => s.accountId === 'a')?.readFailure).toBeUndefined()
})
it('a termination failure leaves no next read to show', async () => {
  readClaude.mockResolvedValueOnce({ ok: true, fiveHour: null, weekly: null })
  await service.refresh('a')
  expect(service.snapshot('a')?.nextReadAt).toBeDefined()
  readClaude.mockRejectedValue(new ProcessGroupTerminationError('still alive'))
  await service.refresh('a', { manual: true })
  expect(service.snapshot('a')).not.toBeNull()
  expect(service.snapshot('a')?.nextReadAt).toBeUndefined()
})
it('stopping clears every pending read timer', async () => {
  readClaude.mockResolvedValue(usageFailure('error'))
  service.start()
  await advance(10_000)
  await service.stop()
  const calls = readClaude.mock.calls.length
  expect(vi.getTimerCount()).toBe(0)
  await advance(3_600_000)
  expect(readClaude).toHaveBeenCalledTimes(calls)
})
it('reconciliation starts new accounts, removes old snapshots and does not reset existing timers', async () => {
  service.start()
  await advance(10_000)
  store.update((s) => {
    s.aiAccounts = s.aiAccounts.filter((a) => a.id !== 'a')
    s.aiAccounts.push({
      id: 'd',
      vendor: 'claude',
      label: 'd',
      configDir: '/d',
      email: null,
      createdAt: new Date().toISOString()
    })
  })
  service.start()
  expect(service.snapshot('a')).toBeNull()
  await advance(10_000)
  expect(readClaude.mock.calls.map(([t]) => t.id)).toEqual(['a', 'b', 'd'])
  service.start()
  await advance(885_000)
  expect(readClaude.mock.calls.map(([t]) => t.id)).toEqual(['a', 'b', 'd', 'b'])
})

it('shutdown blocks late automatic refreshes from turn-end handlers', async () => {
  service.start()
  await advance(10_000)
  service.stop()
  const calls = readClaude.mock.calls.length
  await service.refresh('a', { maxAgeMs: 0 })
  expect(readClaude).toHaveBeenCalledTimes(calls)
})
it('an in-flight read cannot erase a more recent exhaustion marker', async () => {
  const pending = Promise.withResolvers<UsageResult>()
  readClaude.mockReturnValue(pending.promise)
  const refreshing = service.refresh('a')
  service.markExhausted('a', null, { window: 'fiveHour' })
  pending.resolve(ok)
  await refreshing
  expect(remainingPct(service.snapshot('a'), Date.now())).toBe(0)
})

it('a session starting during the startup stagger does not postpone its first reading', async () => {
  service.start()
  service.setRunning('c', true)
  await advance(10_000)
  expect(readCodex).toHaveBeenCalledTimes(1)
})

it('a manual read started before the tripwire cannot restore dropped usage', async () => {
  const pending = Promise.withResolvers<UsageResult>()
  readClaude.mockImplementation(({ id }) =>
    id === 'a'
      ? pending.promise
      : Promise.resolve({ ...usageFailure('refused'), clientNotAllowed: true })
  )
  const refreshing = service.refresh('a', { manual: true })
  await service.refresh('b')
  emit.mockClear()
  pending.resolve(ok)
  await refreshing
  expect(service.snapshot('a')).toBeNull()
  expect(emit).not.toHaveBeenCalled()
})

it('publishes both live windows atomically with their own fractions and resets', () => {
  service.observeLiveEvent('a', {
    '_claude/rateLimit': {
      status: 'allowed',
      rateLimitType: 'five_hour',
      resetsAt: 1794284400,
      unifiedWindows: {
        five_hour: { utilization: 0, resetsAt: 1794284400, status: 'allowed' },
        seven_day: { utilization: 0.63, resetsAt: 1794800000, status: 'allowed' }
      }
    }
  })
  expect(service.snapshot('a')).toMatchObject({
    source: 'live-event',
    stale: false,
    fiveHour: { usedPct: 0, resetsAt: new Date(1794284400000).toISOString() },
    weekly: { usedPct: 63, resetsAt: new Date(1794800000000).toISOString() }
  })
  expect(emit).toHaveBeenCalledExactlyOnceWith({ type: 'limits', snapshots: service.all() })
})
it('ignores flat usage without unified windows', () => {
  service.observeLiveEvent('a', {
    '_claude/rateLimit': {
      status: 'allowed',
      rateLimitType: 'five_hour',
      utilization: 0.5
    }
  })
  expect(service.snapshot('a')).toBeNull()
  expect(emit).not.toHaveBeenCalled()
})
it.each(['five_hour', 'seven_day'])('rejection overrides only the %s window', (rateLimitType) => {
  service.observeLiveEvent('a', {
    '_claude/rateLimit': {
      status: 'rejected',
      rateLimitType,
      resetsAt: 1794284400,
      unifiedWindows: {
        five_hour: { utilization: 0.2, resetsAt: 1794284400, status: 'allowed' },
        seven_day: { utilization: 0.63, resetsAt: 1794800000, status: 'allowed' }
      }
    }
  })
  expect(service.snapshot('a')).toMatchObject({
    fiveHour: { usedPct: rateLimitType === 'five_hour' ? 100 : 20 },
    weekly: { usedPct: rateLimitType === 'seven_day' ? 100 : 63 }
  })
})
it('ignores invalid and unknown windows while retaining a valid sibling', () => {
  service.observeLiveEvent('a', {
    '_claude/rateLimit': {
      status: 'allowed',
      rateLimitType: 'other',
      unifiedWindows: {
        five_hour: { utilization: '0.2' },
        seven_day: { utilization: 1 },
        other: { utilization: 0.3 }
      }
    }
  })
  expect(service.snapshot('a')).toMatchObject({
    fiveHour: null,
    weekly: { usedPct: 100, resetsAt: null }
  })
})

it('stop aborts every pending read and waits for cleanup without publishing', async () => {
  const cleaned = Promise.withResolvers<UsageResult>()
  const signals: AbortSignal[] = []
  const reader = vi.fn((_target: unknown, signal: AbortSignal) => {
    signals.push(signal)
    return cleaned.promise
  })
  service = new LimitService({ store, emit, readClaude: reader, readCodex: reader })
  const reading = service.refresh('a')
  const codex = service.refresh('c')
  const stopped = vi.fn()
  const stopping = service.stop().then(stopped)
  await Promise.resolve()
  expect(signals.every((s) => s?.aborted)).toBe(true)
  expect(stopped).not.toHaveBeenCalled()
  cleaned.resolve(ok)
  await Promise.all([stopping, reading, codex])
  expect(stopped).toHaveBeenCalledOnce()
  expect(emit).not.toHaveBeenCalled()
})

it.each(['codexMissing', 'unauthorized', 'error'] as const)(
  'exposes %s next to stale usage and clears it after success',
  async (kind) => {
    await service.refresh('c')
    readCodex.mockResolvedValue({ ...usageFailure(kind), message: 'untrusted adapter text' })
    await service.refresh('c', { manual: true })
    expect(service.failure('c')).toBe(kind)
    expect(service.snapshot('c')).toMatchObject({ stale: true, fiveHour: { usedPct: 37 } })
    readCodex.mockResolvedValue(ok)
    await service.refresh('c', { manual: true })
    expect(service.failure('c')).toBeNull()
  }
)

it('stop surfaces a process group termination failure', async () => {
  const error = new ProcessGroupTerminationError('still alive')
  const reader = (_target: unknown, signal: AbortSignal): Promise<UsageResult> =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(error), { once: true })
    })
  service = new LimitService({ store, emit, readClaude: reader, readCodex: reader })
  const reading = service.refresh('c')
  await expect(service.stop()).rejects.toBe(error)
  await expect(reading).resolves.toBeNull()
})

it('retains an ordinary refresh termination failure and never polls that target again', async () => {
  const error = new ProcessGroupTerminationError('still alive')
  readCodex.mockRejectedValueOnce(error)
  service.start()
  await service.refresh('c')
  expect(service.failure('c')).toBe('terminationFailed')
  await advance(900_000)
  await service.refresh('c', { manual: true })
  expect(readCodex).toHaveBeenCalledTimes(1)
  await expect(service.stop()).rejects.toBe(error)
  service = new LimitService({ store, emit, readClaude, readCodex })
})

it('polls a default login referenced by a session after account assignment', () => {
  store.update((d) => {
    d.spaces[0].identity.claudeAccountIds = ['a']
    d.spaces[0].identity.codexAccountIds = ['c']
    d.projects.push({
      id: 'p',
      spaceId: d.spaces[0].id,
      name: 'P',
      slug: 'p',
      repoPath: root,
      secrets: [],
      overrides: {}
    })
    d.sessions.push(sessionOf('s', { accountId: null }))
  })
  expect(limitTargets(store.get()).filter(({ id }) => id === 'default:claude')).toEqual([
    { id: 'default:claude', vendor: 'claude', configDir: null }
  ])
})

it('starts windows outside sessions and emits only limit snapshots', async () => {
  await service.stop()
  store.update((state) => {
    state.aiAccounts[0].startWindow = true
  })
  const before = store.get()
  readClaude.mockResolvedValue({ ok: true, fiveHour: null, weekly: null })
  const startWindow = vi.fn(async () => {
    readClaude.mockResolvedValue({
      ok: true,
      fiveHour: { usedPct: 0, resetsAt: new Date(Date.now() + 18_000_000).toISOString() },
      weekly: null
    })
  })
  service = new LimitService({ store, emit, readClaude, readCodex, startWindow })
  service.start()
  await advance(0)
  expect(startWindow).toHaveBeenCalledTimes(1)
  expect(service.snapshot('a')?.windowStart).toMatchObject({
    startedAt: expect.any(String),
    resetsAt: expect.any(String)
  })
  expect(store.get()).toEqual(before)
  expect(emit.mock.calls.every(([event]) => event.type === 'limits')).toBe(true)
})

it('does not invent a snapshot or exhaust retries when the first usage read fails', async () => {
  await service.stop()
  store.update((state) => {
    state.aiAccounts[0].startWindow = true
  })
  readClaude.mockResolvedValue(usageFailure('no-token'))
  const startWindow = vi.fn()
  service = new LimitService({ store, emit, readClaude, readCodex, startWindow })
  service.start()
  await advance(180_000)
  expect(startWindow).not.toHaveBeenCalled()
  expect(service.snapshot('a')).toBeNull()
  store.update((state) => {
    state.aiAccounts[0].startWindow = false
  })
  service.start()
  expect(service.snapshot('a')?.windowStart).toBeUndefined()
})

it('retains startup status through refused reads without recreating usage and clears it on opt-out', async () => {
  await service.stop()
  store.update((state) => {
    state.aiAccounts[0].startWindow = true
  })
  readClaude.mockResolvedValue({ ok: true, fiveHour: null, weekly: null })
  service = new LimitService({
    store,
    emit,
    readClaude,
    readCodex,
    startWindow: async () => {
      throw new Error('Model discovery failed')
    }
  })
  service.start()
  await advance(180_000)
  expect.soft(service.snapshot('a')?.windowStart).toEqual({ error: 'Model discovery failed' })
  readClaude.mockResolvedValue(usageFailure('refused'))
  await service.refresh('a')
  expect.soft(service.snapshot('a')).toMatchObject({ fiveHour: null, stale: true })
  readClaude.mockResolvedValue(ok)
  await service.refresh('a', { manual: true })
  expect.soft(service.snapshot('a')?.windowStart).toEqual({ error: 'Model discovery failed' })
  expect
    .soft(service.all().find((reading) => reading.accountId === 'a'))
    .toEqual(service.snapshot('a'))
  store.update((state) => {
    state.aiAccounts[0].startWindow = false
  })
  service.start()
  expect.soft(service.snapshot('a')?.windowStart).toBeUndefined()
})

it.each([
  ['claude', true, 900_000],
  ['codex', true, 300_000],
  ['codex', false, 900_000]
] as const)(
  'defers %s startup checks at its poll interval while running=%s',
  async (vendor, running, interval) => {
    await service.stop()
    store.update((state) => {
      state.aiAccounts = [{ ...state.aiAccounts[0], vendor, startWindow: true }]
    })
    const read = vendor === 'claude' ? readClaude : readCodex
    read.mockResolvedValue({
      ok: true,
      fiveHour: running ? null : { usedPct: 20, resetsAt: null },
      weekly: null
    })
    const startWindow = vi.fn()
    service = new LimitService({ store, emit, readClaude, readCodex, startWindow })
    service.setRunning('a', running)
    service.start()
    await advance(0)
    read.mockClear()
    await advance(interval - 1)
    expect(read).not.toHaveBeenCalled()
    await advance(1)
    expect(read).toHaveBeenCalled()
    expect(startWindow).not.toHaveBeenCalled()
  }
)

it('notifies exhaustion from fresh readings and live windows, and unsubscribes', async () => {
  const exhausted = vi.fn()
  const off = service.onExhausted(exhausted)
  const resetsAt = new Date(Date.now() + 3600000).toISOString()
  readClaude.mockResolvedValue({ ok: true, fiveHour: { usedPct: 100, resetsAt }, weekly: null })
  await service.refresh('a')
  expect(exhausted).toHaveBeenLastCalledWith('a', null)
  service.observeLiveEvent('b', {
    '_claude/rateLimit': {
      status: 'rejected',
      rateLimitType: 'seven_day',
      resetsAt
    }
  })
  expect(exhausted).toHaveBeenLastCalledWith('b', null)
  expect(exhausted).toHaveBeenCalledTimes(2)
  readClaude.mockResolvedValue(usageFailure('error'))
  await service.refresh('a')
  expect(exhausted).toHaveBeenCalledTimes(2)
  off()
  service.markExhausted('a', resetsAt)
  expect(exhausted).toHaveBeenCalledTimes(2)
})

function hitSession(
  id: string,
  limitId: string,
  resetsAt: string,
  window: 'fiveHour' | 'weekly' | null
): Session {
  return sessionOf(id, {
    agent: limitId === 'c' ? 'codex' : 'claude',
    accountId: limitId,
    limitHit: {
      limitId,
      at: resetsAt,
      window,
      resetsAt,
      estimated: false,
      kind: 'exhausted',
      error: 'limit'
    }
  })
}
it.each(['a', 'c'])(
  'a reached %s account survives a restart even when its read fails',
  async (id) => {
    const reset = new Date(Date.now() + 3_600_000).toISOString()
    store.update((s) => {
      s.sessions.push(hitSession('s1', id, reset, 'weekly'))
    })
    readClaude.mockResolvedValue(usageFailure('refused'))
    readCodex.mockResolvedValue(usageFailure('error'))
    service.start()
    expect(service.snapshot(id)).toMatchObject({ weekly: { usedPct: 100, resetsAt: reset } })
    expect(service.exhaustedUntil(id)).toBe(Date.parse(reset))
    await advance(10_000)
    expect(service.snapshot(id)).toMatchObject({ weekly: { usedPct: 100, resetsAt: reset } })
  }
)
it('a limit whose reset already passed is not restored after a restart', () => {
  store.update((s) => {
    s.sessions.push(hitSession('s1', 'a', new Date(Date.now() - 1_000).toISOString(), 'fiveHour'))
  })
  service.start()
  expect(service.snapshot('a')).toBeNull()
})
it.each(['claude', 'codex'] as const)(
  'a reached default %s login survives a restart through its paused session',
  (vendor) => {
    const id = defaultLimitId(vendor)
    const reset = new Date(Date.now() + 3_600_000).toISOString()
    store.update((s) => {
      s.sessions.push(
        sessionOf('d', {
          agent: vendor,
          accountId: null,
          limitHit: {
            limitId: id,
            at: '2030-01-01T00:00:00.000Z',
            window: 'fiveHour',
            resetsAt: reset,
            estimated: false,
            kind: 'exhausted',
            error: 'limit'
          }
        })
      )
    })
    service.start()
    expect(service.snapshot(id)).toMatchObject({ fiveHour: { usedPct: 100, resetsAt: reset } })
  }
)
it('the latest reset still ahead wins when several paused sessions share an account', () => {
  const soon = new Date(Date.now() + 1_000).toISOString()
  const later = new Date(Date.now() + 7_200_000).toISOString()
  const past = new Date(Date.now() - 1_000).toISOString()
  store.update((s) => {
    s.sessions.push(
      hitSession('s1', 'a', soon, 'fiveHour'),
      hitSession('s2', 'a', later, 'weekly'),
      hitSession('s3', 'a', past, 'fiveHour')
    )
  })
  service.start()
  expect(service.snapshot('a')).toMatchObject({ weekly: { usedPct: 100, resetsAt: later } })
})
it('a Grok account is restored from the limit recorded on its session', () => {
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  store.update((s) => {
    s.aiAccounts.push({
      id: 'g',
      vendor: 'grok',
      label: 'g',
      configDir: '/g',
      email: null,
      createdAt: new Date().toISOString()
    })
    s.sessions.push({ ...hitSession('gs', 'g', reset, null), agent: 'grok' })
  })
  service.start()
  expect(service.snapshot('g')).toMatchObject({ fiveHour: { usedPct: 100, resetsAt: reset } })
})
it('the tripwire leaves Codex readings fresh', async () => {
  await service.refresh('a')
  await service.refresh('c')
  readClaude.mockResolvedValue({ ...usageFailure('refused'), clientNotAllowed: true })
  await service.refresh('a')
  expect(service.snapshot('a')?.stale).toBe(true)
  expect(service.snapshot('c')?.stale).toBe(false)
})
it('a refused read marks the reached reading stale instead of deleting it', async () => {
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  service.markExhausted('a', reset, { window: 'fiveHour' })
  readClaude.mockResolvedValue(usageFailure('refused'))
  await service.refresh('a')
  expect(service.snapshot('a')).toMatchObject({
    fiveHour: { usedPct: 100, resetsAt: reset },
    stale: true
  })
})
it('a Claude account added while slowed waits an hour for its first read', async () => {
  readClaude.mockResolvedValue({ ...usageFailure('refused'), clientNotAllowed: true })
  await service.refresh('a')
  store.update((s) => {
    s.aiAccounts.push({
      id: 'd',
      vendor: 'claude',
      label: 'd',
      configDir: '/d',
      email: null,
      createdAt: new Date().toISOString()
    })
  })
  service.start()
  readClaude.mockResolvedValue(ok)
  await advance(3_599_000)
  expect(readClaude.mock.calls.filter(([t]) => t.id === 'd')).toHaveLength(0)
  await advance(11_000)
  expect(readClaude.mock.calls.filter(([t]) => t.id === 'd')).toHaveLength(1)
})

it('reads no usage while an account is signed out and resumes with a manual read once it signs in', async () => {
  await service.stop()
  let signedOut = true
  service = new LimitService({
    store,
    emit,
    readClaude,
    readCodex,
    needsSignIn: (id) => id === 'a' && signedOut
  })
  service.start()
  await advance(2_000_000)
  const readsOfA = (): number => readClaude.mock.calls.filter(([t]) => t.id === 'a').length
  expect(readsOfA()).toBe(0)
  await service.refresh('a', { manual: true })
  expect(readsOfA()).toBe(0)
  signedOut = false
  await service.refresh('a', { manual: true })
  expect(readsOfA()).toBe(1)
  await advance(900_000)
  expect(readsOfA()).toBe(2)
})

it('does not start the 5-hour window of a signed-out account', async () => {
  await service.stop()
  store.update((state) => {
    state.aiAccounts[0].startWindow = true
  })
  readClaude.mockResolvedValue({ ok: true, fiveHour: null, weekly: null })
  const startWindow = vi.fn(async () => {})
  service = new LimitService({
    store,
    emit,
    readClaude,
    readCodex,
    startWindow,
    needsSignIn: (id) => id === 'a'
  })
  service.start()
  await advance(1_800_000)
  expect(startWindow).not.toHaveBeenCalled()
  expect(readClaude.mock.calls.map(([t]) => t.id)).not.toContain('a')
})
