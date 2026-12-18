import { expect, it } from 'vitest'
import type { PendingPrompt } from '../../src/shared/types'
import { placeOver } from '../../src/shared/prompt-queue'
import {
  composeTurn,
  movePrompt,
  promoteToNext,
  promptDisplay
} from '../../src/main/agents/queue-edit'
import { t } from '../../src/renderer/src/strings/t'

function entry(
  id: string,
  options: Partial<
    Pick<PendingPrompt, 'sessionId' | 'origin' | 'status' | 'startsTurn' | 'text'>
  > = {}
): PendingPrompt {
  return {
    id,
    sessionId: 's',
    text: id,
    origin: 'user',
    images: [],
    fromSessionId: null,
    startsTurn: true,
    status: 'queued',
    createdAt: '2026-11-09T00:00:00Z',
    ...options
  }
}

const ids = (prompts: PendingPrompt[]): string[] => prompts.map(({ id }) => id)

it('placeOver puts an entry ahead of the one above and behind the one below, skipping continue entries', () => {
  const prompts = [entry('resume', { origin: 'continue' }), entry('a'), entry('b'), entry('c')]
  expect(placeOver(prompts, 'c', 'a')).toBe('a')
  expect(placeOver(prompts, 'a', 'b')).toBe('c')
  expect(placeOver(prompts, 'b', 'c')).toBeNull()
  expect(placeOver(prompts, 'a', 'a')).toBeUndefined()
  expect(placeOver(prompts, 'a', 'resume')).toBeUndefined()
})

it('movePrompt moves within its session, null means after the session’s last entry', () => {
  const prompts = [entry('a'), entry('x', { sessionId: 'other' }), entry('b'), entry('c')]
  expect(ids(movePrompt(prompts, 's', 'a', null))).toEqual(['x', 'b', 'c', 'a'])
  expect(ids(movePrompt(prompts, 's', 'c', 'b'))).toEqual(['a', 'x', 'c', 'b'])
  expect(() =>
    movePrompt([entry('resume', { origin: 'continue' }), entry('a')], 's', 'a', 'resume')
  ).toThrow(t('errors.promptNotEditable'))
})

it('promoteToNext goes ahead of the session’s other queued entries but behind the dispatched one', () => {
  const prompts = [entry('sent', { status: 'dispatched' }), entry('a'), entry('b')]
  expect(ids(promoteToNext(prompts, 's', 'b'))).toEqual(['sent', 'b', 'a'])
})

it('composeTurn carries informs and messages with the oldest starter, but sends commands alone', () => {
  const inform = entry('inform', { origin: 'handoff', startsTurn: false })
  const wake = entry('wake', { origin: 'message' })
  const first = entry('first')
  const second = entry('second')
  const compact = entry('compact', { text: '/compact' })
  expect(composeTurn([inform, wake, first, second])).toEqual({
    entries: [inform, wake, first],
    command: false
  })
  expect(composeTurn([inform, compact, second])).toEqual({ entries: [compact], command: true })
})

it('tracks exact prompt ranges while hiding rules and message riders', () => {
  const pieces = [
    { text: 'rules', shown: 'hidden' as const, taskRules: true as const },
    { text: 'notice', shown: 'context' as const },
    { text: 'message', shown: 'hidden' as const },
    { text: 'operator 😀', shown: 'operator' as const },
    { text: 'more', shown: 'operator' as const }
  ]
  const text = pieces.map((piece) => piece.text).join('\n\n')
  const display = promptDisplay(pieces)
  expect(display).toEqual({
    texts: [
      [24, 35],
      [37, 41]
    ],
    context: [[7, 13]]
  })
  expect(display?.texts.map(([start, end]) => text.slice(start, end))).toEqual([
    'operator 😀',
    'more'
  ])
  expect(promptDisplay([pieces[0], pieces[3]])).toBeUndefined()
  expect(promptDisplay([pieces[1], pieces[2]])).toBeUndefined()
  expect(promptDisplay([pieces[2], pieces[3]])).toEqual({ texts: [[9, 20]], context: [] })
})

it('a promoted waking message runs before an already queued command', () => {
  const message = entry('message', { origin: 'message' })
  const command = entry('command', { text: '/compact' })
  expect(composeTurn(promoteToNext([command, message], 's', message.id, ['message']))).toEqual({
    entries: [message],
    command: false
  })
  expect(composeTurn([command, message])).toEqual({ entries: [command], command: true })
  expect(composeTurn([{ ...message, startsTurn: false }, command])).toEqual({
    entries: [command],
    command: true
  })
})
