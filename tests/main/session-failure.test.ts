import { RequestError } from '@agentclientprotocol/sdk'
// The copy claude-agent-acp depends on, hoisted by npm; a nested copy would fail this import.
import { USAGE_LIMIT_ERROR_PREFIXES } from '@anthropic-ai/claude-agent-sdk'
import { expect, it } from 'vitest'
import {
  failureError,
  failureReply,
  replayedFailureAsReply,
  sessionFailureOf,
  type SessionFailure
} from '../../src/main/agents/session-failure'
import { classifyTurnError, stopKindOf } from '../../src/main/limits/live-event'
import { requestErrorReason } from '../../src/main/agents/acp-session'
import { messageOf } from '../../src/shared/errors'

const failure = (
  category: string,
  actions: string[],
  title: string,
  severity = 'error'
): SessionFailure => ({ id: 'turn-1:error', category, severity, title, actions })

const meta = (value: unknown): Record<string, unknown> => ({
  jetbrains: { air: { version: 1, sessionFailure: value } }
})

// Each row: a Claude error path, the rejection Claude sends without typed failures, and the
// failure it sends with them. Both must read and be handled the same.
type Row = [string, RequestError, SessionFailure, ReturnType<typeof classifyTurnError>]

const LIMIT = "You've hit your limit · resets 3pm (Europe/Kyiv)"
const NO_TOOL_RESULTS = 'Claude ended the turn without returning results for tool calls: t1'

it.each<Row>([
  [
    'a usage limit',
    RequestError.internalError({ errorKind: 'rate_limit' }, LIMIT),
    failure('limit', [], LIMIT),
    'exhausted'
  ],
  [
    'an out-of-extra-usage limit',
    RequestError.internalError({ errorKind: 'rate_limit' }, "You're out of extra usage"),
    failure('limit', [], "You're out of extra usage"),
    'exhausted'
  ],
  [
    'a rate limit',
    RequestError.internalError({ errorKind: 'rate_limit' }, 'API Error: 429 rate_limit_error'),
    failure('limit', ['retry'], 'API Error: 429 rate_limit_error'),
    'exhausted'
  ],
  [
    'a billing hold',
    RequestError.internalError({ errorKind: 'billing_error' }, 'Credit balance is too low'),
    failure('limit', [], 'Credit balance is too low'),
    'other'
  ],
  [
    'an overloaded provider',
    RequestError.internalError({ errorKind: 'overloaded' }, 'API Error: 529 Overloaded'),
    failure('service', ['retry'], 'API Error: 529 Overloaded'),
    'other'
  ],
  [
    'a provider error naming a lost connection',
    RequestError.internalError({ errorKind: 'unknown' }, 'API Error: Connection error.'),
    failure('service', ['retry'], 'API Error: Connection error.'),
    'connection'
  ],
  [
    'a spent budget',
    RequestError.internalError(undefined, 'Reached maximum budget ($5)'),
    failure('limit', ['new_session'], 'Reached maximum budget ($5)'),
    'other'
  ],
  [
    'a turn limit',
    RequestError.internalError(undefined, 'error_max_turns'),
    failure('limit', ['new_session'], 'error_max_turns'),
    'other'
  ],
  [
    'tool calls left without results',
    RequestError.internalError({ errorKind: 'incomplete_tool_call' }, NO_TOOL_RESULTS),
    failure('service', ['retry', 'new_session'], NO_TOOL_RESULTS),
    'incompleteTool'
  ],
  [
    'a turn ended without a result',
    RequestError.internalError(undefined, 'The turn ended without a result'),
    failure('service', ['retry', 'new_session'], 'The turn ended without a result'),
    'other'
  ]
])('%s reads and is handled as Claude reports it today', (_name, today, typed, kind) => {
  const rebuilt = failureError(typed)
  expect(classifyTurnError('claude', today)).toBe(kind)
  expect(classifyTurnError('claude', rebuilt)).toBe(kind)
  expect(stopKindOf(rebuilt, 'claude')).toBe(stopKindOf(today, 'claude'))
  expect(rebuilt).toBeInstanceOf(RequestError)
  expect(rebuilt.code).toBe(today.code)
  expect(messageOf(rebuilt)).toBe(messageOf(today))
  expect(requestErrorReason(rebuilt)).toBe(requestErrorReason(today))
})

it.each([
  ['a lost connection', 'The connection to Claude was lost.'],
  ['a worker shutting down', 'The Claude worker is shutting down.']
])('%s is a connection cut, though its detail is hidden', (_name, title) => {
  expect(
    classifyTurnError('claude', failureError(failure('connection', ['new_session'], title)))
  ).toBe('connection')
  expect(
    classifyTurnError('claude', RequestError.internalError({ errorKind: 'transport_lost' }))
  ).toBe('connection')
})

it.each(USAGE_LIMIT_ERROR_PREFIXES)('a quota failure saying "%s…" is a usage limit', (prefix) => {
  const error = failureError(failure('limit', [], `${prefix} · resets 3pm`))
  expect(classifyTurnError('claude', error)).toBe('exhausted')
})

it('a sign-in request stays the rejection it is today', () => {
  expect(classifyTurnError('claude', RequestError.authRequired())).toBe('auth')
})

it('reads a failure from AIR metadata and nothing else', () => {
  expect(sessionFailureOf(meta({ ...failure('limit', ['retry'], 'x'), revision: 2 }))).toEqual(
    failure('limit', ['retry'], 'x')
  )
  expect(sessionFailureOf(meta({ id: 'a', category: 'limit', severity: 'error' }))).toBeNull()
  expect(sessionFailureOf({ sessionFailure: failure('limit', [], 'x') })).toBeNull()
  expect(sessionFailureOf(undefined)).toBeNull()
})

it('a provider error shows its text as a reply; one offering a new session does not', () => {
  expect(failureReply('s1', failure('limit', [], LIMIT))).toEqual({
    sessionId: 's1',
    update: {
      sessionUpdate: 'agent_message_chunk',
      messageId: 'turn-1:error',
      content: { type: 'text', text: LIMIT }
    }
  })
  expect(failureReply('s1', failure('connection', ['new_session'], 'lost'))).toBeNull()
})

it('a replayed usage limit becomes the reply it was; other updates pass unchanged', () => {
  const replayed = {
    sessionId: 's1',
    update: {
      sessionUpdate: 'session_info_update' as const,
      _meta: meta(failure('limit', [], LIMIT))
    }
  }
  expect(replayedFailureAsReply(replayed).update).toMatchObject({
    sessionUpdate: 'agent_message_chunk',
    content: { text: LIMIT }
  })
  const warning = {
    sessionId: 's1',
    update: {
      sessionUpdate: 'session_info_update' as const,
      _meta: meta(failure('limit', [], 'Retrying', 'warning'))
    }
  }
  expect(replayedFailureAsReply(warning)).toBe(warning)
})
