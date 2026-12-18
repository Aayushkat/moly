import { expect, it } from 'vitest'
import { RequestError } from '@agentclientprotocol/sdk'
import {
  codexResumeAction,
  rejectedEncryptedReasoning,
  withoutEncryptedReasoning
} from '../../src/main/codex/resume-history'

it.each([
  new Error('The encrypted content could not be verified.'),
  new RequestError(-32603, 'Request failed', { error: { code: 'invalid_encrypted_content' } }),
  new Error('wrapper', { cause: new Error('Server rejected encrypted reasoning items') })
])('retries a server rejection of encrypted reasoning once', (error) => {
  expect(rejectedEncryptedReasoning(error)).toBe(true)
  expect(codexResumeAction(error, false)).toBe('drop-reasoning')
  expect(codexResumeAction(error, true)).toBe('handoff')
})

it.each([
  'Unauthorized',
  'Connection reset',
  'invalid model',
  'reasoning effort is invalid',
  'encrypted content',
  'encrypted content verified successfully',
  'rate limit exceeded'
])('does not strip history for %s', (message) => {
  expect(codexResumeAction(new Error(message), false)).toBe('handoff')
})

it('drops encrypted response items and compacted reasoning, retaining messages, tool steps and visible reasoning', () => {
  const encrypted = { type: 'reasoning', encrypted_content: 'opaque' }
  const message = { type: 'message', content: 'keep' }
  const rows = [
    { type: 'session_meta', payload: { id: 'thread' } },
    { type: 'response_item', payload: encrypted },
    { type: 'response_item', payload: message },
    { type: 'response_item', payload: { type: 'function_call', arguments: '{}' } },
    { type: 'event_msg', payload: { type: 'agent_reasoning', text: 'step' } },
    {
      type: 'compacted',
      payload: { message: 'summary', replacement_history: [encrypted, message] }
    }
  ]
  const result = withoutEncryptedReasoning(rows.map((row) => JSON.stringify(row)).join('\n'))
  expect(result.split('\n').map((line) => JSON.parse(line))).toEqual([
    rows[0],
    rows[2],
    rows[3],
    rows[4],
    { type: 'compacted', payload: { message: 'summary', replacement_history: [message] } }
  ])
  expect(() => withoutEncryptedReasoning('truncated')).toThrow()
})
