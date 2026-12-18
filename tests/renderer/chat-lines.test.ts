import type { ThreadMessageLike } from '@assistant-ui/react'
import { expect, it } from 'vitest'
import { interleaveLines } from '../../src/renderer/src/chat-lines'

const message = (id: string, startedAt?: string): ThreadMessageLike => ({
  id,
  role: startedAt ? 'assistant' : 'user',
  content: [{ type: 'text', text: id }],
  ...(startedAt ? { metadata: { custom: { startedAt } } } : {})
})
const line = (id: string, at: string): { id: string; at: string; text: string } => ({
  id,
  at,
  text: id
})
const ids = (messages: ThreadMessageLike[]): (string | undefined)[] => messages.map(({ id }) => id)

it('puts each line before the first message that started after it, oldest first', () => {
  const messages = [
    message('ask'),
    message('reply', '2026-11-16T10:00:05Z'),
    message('again'),
    message('second', '2026-11-16T12:00:00Z')
  ]
  const lines = [
    line('overnight', '2026-11-16T03:00:00Z'),
    line('during', '2026-11-16T10:00:20Z'),
    line('night', '2026-11-16T02:00:00Z'),
    line('later', '2026-11-16T13:00:00Z')
  ]
  expect(ids(interleaveLines(messages, lines))).toEqual([
    'line:night',
    'line:overnight',
    'ask',
    'reply',
    'line:during',
    'again',
    'second',
    'line:later'
  ])
})

it('shows lines as timestamped system messages', () => {
  expect(interleaveLines([], [line('built', '2026-11-16T10:00:00Z')])).toEqual([
    {
      id: 'line:built',
      role: 'system',
      content: [{ type: 'text', text: 'built' }],
      metadata: { custom: { lineAt: '2026-11-16T10:00:00Z' } }
    }
  ])
})

it('puts lines after a message waiting for its reply, and keeps the messages as they are with no lines', () => {
  const messages = [message('reply', '2026-11-16T10:00:00Z'), message('ask')]
  expect(ids(interleaveLines(messages, [line('built', '2026-11-16T09:00:00Z')]))).toEqual([
    'line:built',
    'reply',
    'ask'
  ])
  expect(ids(interleaveLines(messages, [line('built', '2026-11-16T11:00:00Z')]))).toEqual([
    'reply',
    'ask',
    'line:built'
  ])
  expect(interleaveLines(messages, [])).toBe(messages)
})

it('keeps a line timed after a prompt was sent below that prompt, before its reply began', () => {
  const messages = [
    message('ask', '2026-11-16T10:00:00Z'),
    message('reply', '2026-11-16T10:00:30Z')
  ]
  expect(ids(interleaveLines(messages, [line('planned', '2026-11-16T10:00:10Z')]))).toEqual([
    'ask',
    'line:planned',
    'reply'
  ])
})

it('carries a line’s Undo this merge into its message', () => {
  const undoMerge = { projectId: 'p', taskId: 't1' }
  const [shown] = interleaveLines([], [{ ...line('merged', '2026-11-16T10:00:00Z'), undoMerge }])
  expect(shown.metadata?.custom).toEqual({ lineAt: '2026-11-16T10:00:00Z', undoMerge })
})
