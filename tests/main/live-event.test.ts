import { expect, it } from 'vitest'
import {
  backgroundLimitError,
  classifyTurnError,
  parseClaudeRateLimit
} from '../../src/main/limits/live-event'

it.each([
  [{ code: -32603, message: 'Rate limit exceeded' }, 'exhausted'],
  [{ code: -32603, message: 'You hit the usage limit reached for today' }, 'exhausted'],
  [{ code: -32000, message: 'Authentication required' }, 'auth'],
  [{ code: -32603, message: 'Disk quota exceeded' }, 'other'],
  [{ code: -32603, message: 'error at src/429.ts:429' }, 'other'],
  [{ code: -32603, message: 'HTTP 429 from MCP server docs' }, 'other'],
  [{ code: -32603, message: 'Internal error', data: { detail: 'rate limit exceeded' } }, 'other'],
  [{ code: -32603, message: 'Authentication required' }, 'other'],
  ['rate limit', 'other']
])('classifyTurnError("grok", %j) is %s', (error, expected) => {
  expect(classifyTurnError('grok', error)).toBe(expected)
})

it.each([
  [{ code: -32000, message: 'Authentication required' }, 'auth'],
  [{ code: -32000, message: 'Authentication required: run claude auth login' }, 'auth'],
  [
    { code: -32603, message: 'Internal error', data: { errorKind: 'authentication_failed' } },
    'auth'
  ],
  [{ code: -32000, message: 'Session not found' }, 'other'],
  [{ code: -32000, message: 'MCP server docs: authentication required' }, 'other'],
  [{ code: -32603, message: 'Authentication required' }, 'other']
])('classifyTurnError("claude", %j) is %s', (error, expected) => {
  expect(classifyTurnError('claude', error)).toBe(expected)
})

it('leaves a Codex authRequired error to the Codex rules', () => {
  expect(classifyTurnError('codex', { code: -32000, message: 'Authentication required' })).toBe(
    'other'
  )
})

it('classifies a dangling Claude tool call as incompleteTool', () => {
  expect(
    classifyTurnError('claude', {
      code: -32603,
      message: 'Internal error',
      data: { errorKind: 'incomplete_tool_call' }
    })
  ).toBe('incompleteTool')
})

it.each([
  ["You've hit your 5-hour limit · resets 4:30pm", true],
  ["You've hit your weekly limit · resets tomorrow", true],
  ['HTTP 429 from MCP server', false],
  ['The test expects "You\'ve hit your 5-hour limit"', false],
  ["Reviewed the files.\nYou've hit your 5-hour limit · resets 4:30pm", true],
  ["You've hit your 5-hour limit · resets 4:30pm\nThen carried on normally.", false],
  ['Disk quota exceeded', false]
])('recognizes a background account limit: %s', (message, expected) => {
  expect(backgroundLimitError('claude', message)).toBe(expected)
})

const CANT_REACH = "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)"

it.each([
  CANT_REACH,
  `Internal error: ${CANT_REACH}`,
  'API Error: Can’t reach the API server',
  'Cannot reach host api.anthropic.com',
  'getaddrinfo ENOTFOUND api.anthropic.com',
  'getaddrinfo EAI_AGAIN api.openai.com',
  'DNS lookup failed'
])('classifies "%s" as a connection error for every agent', (message) => {
  for (const agent of ['claude', 'codex', 'grok'] as const) {
    expect(classifyTurnError(agent, { code: -32603, message })).toBe('connection')
  }
})

it('classifies the cannot-reach text in error details as a connection error', () => {
  expect(
    classifyTurnError('claude', {
      code: -32603,
      message: 'Internal error',
      data: { details: CANT_REACH }
    })
  ).toBe('connection')
})

it.each([
  'cannot reach target branch',
  "I can't reach a conclusion",
  'Invalid DNS name in proxy config',
  'The test reached the end'
])('keeps "%s" as other', (message) => {
  expect(classifyTurnError('claude', { code: -32603, message })).toBe('other')
})

it('decides a Grok limit before the cannot-reach text', () => {
  expect(
    classifyTurnError('grok', { code: -32603, message: `Rate limit exceeded. ${CANT_REACH}` })
  ).toBe('exhausted')
})

it.each([
  ['seven_day_opus', { family: 'opus' }],
  ['seven_day_sonnet', { family: 'sonnet' }],
  ['seven_day_fable', { family: 'fable' }],
  ['seven_day_overage_included', { family: null }]
])('reads a rejected %s event as the model limit %j with no window', (rateLimitType, model) => {
  const event = parseClaudeRateLimit({
    '_claude/rateLimit': { status: 'rejected', rateLimitType, resetsAt: 1798000000 }
  })
  expect(event).toMatchObject({ model, window: null, windows: {} })
})

it.each(['five_hour', 'seven_day', 'overage', 'constructor', 'toString'])(
  'reads a %s event as no model limit',
  (rateLimitType) => {
    const event = parseClaudeRateLimit({
      '_claude/rateLimit': { status: 'rejected', rateLimitType, resetsAt: 1798000000 }
    })
    expect(event?.model).toBeNull()
  }
)
