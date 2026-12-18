import type { ThreadMessageLike } from '@assistant-ui/react'
import { describe, expect, it } from 'vitest'
import { blockToOpen, findInChat, locateMessage, stepMatch } from '../../src/renderer/src/chat-find'
import type { FoldItem } from '../../src/renderer/src/chat-folds'

const message = (id: string, text: string): ThreadMessageLike => ({
  id,
  role: 'assistant',
  content: [{ type: 'text', text }]
})
const plain = (id: string, text: string): FoldItem => ({
  kind: 'message',
  message: message(id, text)
})
const fold = (id: string, messages: ThreadMessageLike[]): FoldItem => ({
  kind: 'fold',
  id,
  messages,
  events: 0,
  digest: { first: '', last: '', merged: 0, stuck: 0 }
})

describe('findInChat', () => {
  const items = [
    fold('fold:earlier', [message('a', 'Deploy failed'), message('b', 'ok')]),
    plain('c', 'retry the DEPLOY')
  ]

  it('finds messages inside folded blocks and names the block', () => {
    expect(findInChat(items, 'deploy')).toEqual([
      { messageId: 'a', foldId: 'fold:earlier' },
      { messageId: 'c', foldId: undefined }
    ])
  })

  it('finds nothing for a blank query', () => {
    expect(findInChat(items, '  ')).toEqual([])
  })

  it('reads string content and ignores parts that are not text', () => {
    const mixed: FoldItem = {
      kind: 'message',
      message: {
        id: 'd',
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'needle' },
          { type: 'text', text: 'hay' }
        ]
      }
    }
    const text: FoldItem = {
      kind: 'message',
      message: { id: 'e', role: 'user', content: 'needle' }
    }
    expect(findInChat([mixed, text], 'needle').map(({ messageId }) => messageId)).toEqual(['e'])
  })
})

describe('stepMatch', () => {
  it('wraps around both ends', () => {
    expect(stepMatch(2, 3, 1)).toBe(0)
    expect(stepMatch(0, 3, -1)).toBe(2)
  })
})

describe('blockToOpen', () => {
  it('names the closed block a match sits in', () => {
    expect(blockToOpen({ messageId: 'a', foldId: 'fold:earlier' }, [])).toBe('fold:earlier')
  })

  it('names nothing for an open block, a loose message or no match', () => {
    expect(
      blockToOpen({ messageId: 'a', foldId: 'fold:earlier' }, ['fold:earlier'])
    ).toBeUndefined()
    expect(blockToOpen({ messageId: 'c' }, [])).toBeUndefined()
    expect(blockToOpen(undefined, [])).toBeUndefined()
  })
})

it('locates rendered messages inside and outside folds and ignores missing ids', () => {
  const items = [fold('earlier', [message('a', 'hay')]), plain('b', 'needle')]
  expect(locateMessage(items, 'a')).toEqual({ messageId: 'a', foldId: 'earlier' })
  expect(locateMessage(items, 'b')).toEqual({ messageId: 'b', foldId: undefined })
  expect(locateMessage(items, 'missing')).toBeUndefined()
  expect(locateMessage(items, undefined)).toBeUndefined()
})
