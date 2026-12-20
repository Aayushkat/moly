import { afterEach, expect, it, vi } from 'vitest'
import { sessionOf } from '../fixtures/session'
import {
  attemptsAfterStability,
  failedTurnAction,
  holdsForSignIn,
  RECOVERY_STABLE_MS,
  mayContinue,
  retryDelay,
  shouldRetry,
  waitsForConnection
} from '../../src/main/agents/recovery-policy'
import { isOperatorQuestion } from '../../src/main/agents/operator-question'
import { classifyTurnError } from '../../src/main/limits/live-event'

it('holds only an ordinary Claude prompt that failed on sign-in', () => {
  expect(holdsForSignIn('claude', 'auth', ['user', 'message'])).toBe(true)
  expect(holdsForSignIn('codex', 'auth', ['user'])).toBe(false)
  expect(holdsForSignIn('claude', 'connection', ['user'])).toBe(false)
  expect(holdsForSignIn('claude', 'auth', ['compact'])).toBe(false)
  expect(holdsForSignIn('claude', 'auth', ['handoff'])).toBe(false)
})

it('offers Resend for a prompt never received, Continue after receipt, nothing for a summary or handover turn', () => {
  expect(failedTurnAction({ received: false, origins: ['user'] })).toBe('resend')
  expect(failedTurnAction({ received: true, origins: ['user', 'message'] })).toBe('continue')
  expect(failedTurnAction({ received: false, origins: ['compact'] })).toBeNull()
  expect(failedTurnAction({ received: true, origins: ['handoff'] })).toBeNull()
  expect(failedTurnAction({ received: false, origins: ['handover'] })).toBeNull()
})

it('allows three attempts with growing pauses for errors other than connection', () => {
  expect([0, 1, 2, 3, 4].map((n) => retryDelay(n, false))).toEqual([1000, 3000, 9000, null, null])
})

it('backs off connection retries up to five minutes', () => {
  expect(Array.from({ length: 9 }, (_, n) => retryDelay(n, true))).toEqual([
    1000, 3000, 9000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000
  ])
})

it('waits for connection only after the fast retry budget', () => {
  for (const attempts of [0, 1, 2, 3, 4, 5, 100]) {
    expect(waitsForConnection(attempts, false)).toBe(false)
    expect(waitsForConnection(attempts, true)).toBe(attempts > 3)
  }
})

it('retries only interrupted work and never auth or exhausted errors', () => {
  expect(shouldRetry('other', true, false, false)).toBe(false)
  expect(shouldRetry('other', true, true, false)).toBe(true)
  expect(shouldRetry('connection', true, false, false)).toBe(true)
  expect(shouldRetry('connection', false, true, false)).toBe(false)
  for (const kind of ['auth', 'exhausted'] as const)
    expect(shouldRetry(kind, true, true, true)).toBe(false)
})

it.each(['claude', 'codex', 'grok'] as const)(
  'classifies %s connection errors centrally',
  (agent) => {
    expect(classifyTurnError(agent, new Error('Connection reset'))).toBe('connection')
    expect(classifyTurnError(agent, new Error('Other failure'))).toBe('other')
  }
)

it('requires consent and an eligible session for automatic continuation', () => {
  const session = sessionOf('s')
  expect(mayContinue(session, false)).toBe(true)
  expect(mayContinue(session, true)).toBe(false)
  for (const patch of [
    { continuationBlocked: true },
    { recoveryExhausted: true },
    { pausedUntil: '2099-01-01' },
    { removing: true },
    { archivedAt: '2026-01-01' },
    { supersededBy: 'next' }
  ])
    expect(mayContinue({ ...session, ...patch }, false)).toBe(false)
})

it('recognizes question payloads even when their title is the question text', () => {
  expect(
    isOperatorQuestion('Which project?', { questions: [{ question: 'Which project?' }] })
  ).toBe(true)
  expect(isOperatorQuestion('Run shell', { command: 'npm run dev' })).toBe(false)
})

it('keeps exhaustion and authentication ahead of connection wording', () => {
  expect(
    classifyTurnError('claude', { message: 'Connection closed', data: { errorKind: 'rate_limit' } })
  ).toBe('exhausted')
  expect(
    classifyTurnError('codex', {
      message: 'Connection closed',
      data: { codexErrorInfo: 'unauthorized' }
    })
  ).toBe('auth')
  expect(
    classifyTurnError('grok', { message: 'Other failure', data: { errorKind: 'rate_limit' } })
  ).toBe('other')
})

afterEach(() => vi.useRealTimers())

it('resets attempts at the named stability threshold', () => {
  vi.useFakeTimers()
  const stableSince = Date.now()
  expect(attemptsAfterStability(3, null, Date.now())).toBe(3)
  vi.advanceTimersByTime(RECOVERY_STABLE_MS - 1)
  expect(attemptsAfterStability(3, stableSince, Date.now())).toBe(3)
  vi.advanceTimersByTime(1)
  expect(attemptsAfterStability(3, stableSince, Date.now())).toBe(0)
})

it('retries recovery startup failures without a dispatched turn', () => {
  expect(shouldRetry('other', false, false, true)).toBe(true)
  expect(shouldRetry('connection', false, false, true)).toBe(true)
})
