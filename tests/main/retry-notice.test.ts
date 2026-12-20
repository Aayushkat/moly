import { expect, it } from 'vitest'
import { retryNoticeOf } from '../../src/main/agents/retry-notice'

const codexError = (error: Record<string, unknown>): unknown => ({
  codex: { error: { willRetry: true, ...error } }
})

type Row = [Record<string, unknown>, string, number?, number?]

it.each<Row>([
  [{ codexErrorInfo: 'serverOverloaded', message: 'Reconnecting... 2/5' }, 'busy', 2, 5],
  [
    { codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 429 } }, message: 'x' },
    'rate_limited'
  ],
  [
    { message: 'exceeded retry limit, last status: 429 Too Many Requests, 3 / 10' },
    'rate_limited',
    3,
    10
  ],
  [{ codexErrorInfo: 'responseStreamDisconnected', message: 'stream closed' }, 'reconnecting'],
  [{ message: 'Reconnecting... 0/5' }, 'reconnecting'],
  [{ message: 'Reconnecting... 7/5' }, 'reconnecting']
])(
  'a Codex retry error %j is %s with the attempt it names, if any',
  (error, kind, attempt, max) => {
    expect(retryNoticeOf('codex', codexError(error))).toEqual(
      attempt === undefined ? { kind } : { kind, attempt, maxAttempts: max }
    )
  }
)

it.each([
  ['an error Codex will not retry', { codex: { error: { willRetry: false, message: 'x' } } }],
  ['an error with no willRetry', { codex: { error: { message: 'x' } } }],
  ['meta that is not a record', 'codex'],
  ['no meta', undefined],
  ['an error that is not a record', { codex: { error: 'retrying' } }]
])('%s is no retry notice', (_name, meta) => {
  expect(retryNoticeOf('codex', meta)).toBeNull()
})

it('Codex retry errors are read only from Codex', () => {
  expect(retryNoticeOf('claude', codexError({ message: '1/5' }))).toBeNull()
  expect(retryNoticeOf('grok', codexError({ message: '1/5' }))).toBeNull()
})

const claudeFailure = (failure: Record<string, unknown>): unknown => ({
  jetbrains: {
    air: {
      version: 1,
      sessionFailure: {
        id: 'turn:error',
        revision: 1,
        actions: [],
        severity: 'warning',
        ...failure
      }
    }
  }
})

it.each<Row>([
  [{ category: 'limit', title: 'Retrying Claude, attempt 2 of 10.' }, 'rate_limited', 2, 10],
  [{ category: 'service', title: 'Retrying Claude, attempt 1 of 10.' }, 'busy', 1, 10],
  [
    {
      category: 'connection',
      title: 'Reconnecting to Claude, attempt 3 of 10. No response after 30s; waiting up to 60s.'
    },
    'reconnecting',
    3,
    10
  ],
  [{ category: 'limit', title: 'Retrying Claude' }, 'rate_limited']
])(
  'a Claude retry warning %j is %s with the attempt it names, if any',
  (failure, kind, attempt, max) => {
    expect(retryNoticeOf('claude', claudeFailure(failure))).toEqual(
      attempt === undefined ? { kind } : { kind, attempt, maxAttempts: max }
    )
  }
)

it.each([
  ['an error-level failure', { category: 'limit', severity: 'error', title: 'attempt 1 of 2' }],
  ['an advisory notice', { category: 'unknown', title: 'Model fallback' }],
  ['a category inherited from Object', { category: 'constructor', title: 'attempt 1 of 2' }]
])('Claude %s is no retry notice', (_name, failure) => {
  expect(retryNoticeOf('claude', claudeFailure(failure))).toBeNull()
})

it('a Claude retry warning is read only from Claude', () => {
  expect(retryNoticeOf('codex', claudeFailure({ category: 'limit', title: 'x' }))).toBeNull()
})
