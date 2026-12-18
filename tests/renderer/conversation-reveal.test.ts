// @vitest-environment jsdom
import { act, createElement, useMemo } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { apply, revealConversation, select, useMoly } from '../../src/renderer/src/store'
import { messageForItem, threadConverter } from '../../src/renderer/src/chat-thread'
import { sessionFolds, visibleMessages } from '../../src/renderer/src/chat-folds'
import { useChatFind } from '../../src/renderer/src/use-chat-find'
import { ChatFindBar } from '../../src/renderer/src/components/ChatFindBar'
import type { ChatItem } from '../../src/shared/types'
import { mockMoly, render, stubScrollIntoView, click, button } from '../fixtures/dom'
import { t } from '../../src/renderer/src/strings/t'

const noItems: ChatItem[] = []
const noFolds: string[] = []
const items: ChatItem[] = [
  { kind: 'user', id: 'u', turnId: 't', content: [{ type: 'text', text: 'needle' }] },
  { kind: 'agent', id: 'a', turnId: 't', content: [{ type: 'text', text: 'first needle' }] },
  { kind: 'user', id: 'u2', turnId: 't', content: [{ type: 'text', text: 'next' }] },
  { kind: 'agent', id: 'a2', turnId: 't', content: [{ type: 'text', text: 'second needle' }] },
  {
    kind: 'user',
    id: 'compact',
    turnId: 'c',
    process: 'handover',
    compactOutcome: { status: 'written' },
    content: []
  },
  { kind: 'agent', id: 'summary', turnId: 'c', content: [{ type: 'text', text: 'summary' }] },
  { kind: 'turn-end', id: 'end', turnId: 'c', stopReason: 'end_turn' }
]

beforeEach(() => {
  useMoly.setState(useMoly.getInitialState(), true)
  mockMoly({ openSession: async () => {} })
  vi.stubGlobal('CSS', { escape: (value: string) => value })
})

const chatRef = { current: document.body }

function Chat(): React.JSX.Element {
  const chat = useMoly((state) => state.chats.s) ?? noItems
  const open = useMoly((state) => state.openFolds.s) ?? noFolds
  const folded = useMemo(() => sessionFolds(threadConverter()(chat)), [chat])
  const find = useChatFind('s', folded, open, chatRef)
  return createElement(
    'div',
    null,
    find && createElement(ChatFindBar, { find }),
    ...visibleMessages(folded, new Set(open), new Date()).map((message) =>
      createElement('div', { key: message.id, 'data-message-id': message.id })
    )
  )
}

it('maps grouped items and repeated-turn segments to the renderer ids', () => {
  expect(messageForItem(items, 'u')).toBe('t:user')
  expect(messageForItem(items, 'a')).toBe('t:agent')
  expect(messageForItem(items, 'u2')).toBe('t:user:u2')
  expect(messageForItem(items, 'a2')).toBe('t:agent:u2')
  expect(messageForItem(items, 'absent')).toBeUndefined()
  expect(messageForItem(items, 'compact')).toBe('c:agent')
})

it('waits for the fresh snapshot, opens the fold and marks the selected match; closing restores it', async () => {
  const scroll = stubScrollIntoView()
  useMoly.setState({ chats: { s: [] } })
  const { container } = render(createElement(Chat))
  act(() => revealConversation('s', 'a2', 'needle'))
  expect(useMoly.getState().chatFind).toBeNull()
  act(() => apply({ type: 'chat-replace', sessionId: 'other', items: [] }))
  expect(useMoly.getState().chatFind).toBeNull()
  act(() => apply({ type: 'chat-replace', sessionId: 's', items }))
  expect(useMoly.getState().pendingReveal).toBeNull()
  expect(useMoly.getState().openFolds.s).toEqual(['fold:earlier'])
  expect(container.querySelector('[data-found]')?.getAttribute('data-message-id')).toBe(
    't:agent:u2'
  )
  expect(scroll).toHaveBeenCalledWith({ block: 'center' })
  expect(container.textContent).toContain('3 of 3')
  await click(button(container, t('chat.find.close')))
  expect(useMoly.getState().openFolds.s).toEqual([])
  expect(container.querySelector('[data-found]')).toBeNull()
})

it('opens Find with the query when the item is no longer in the snapshot', () => {
  stubScrollIntoView()
  render(createElement(Chat))
  act(() => revealConversation('s', 'gone', 'missing phrase'))
  act(() => apply({ type: 'chat-replace', sessionId: 's', items: [] }))
  expect(useMoly.getState().chatFind).toMatchObject({ query: 'missing phrase', target: undefined })
})

it('drops a pending reveal when the author leaves before loading', () => {
  act(() => revealConversation('s', 'a', 'needle'))
  act(() => select(null))
  act(() => apply({ type: 'chat-replace', sessionId: 's', items }))
  expect(useMoly.getState().pendingReveal).toBeNull()
  expect(useMoly.getState().chatFind).toBeNull()
})

it('keeps a token-only palette match in the Find counter and navigation', async () => {
  stubScrollIntoView()
  const { container } = render(createElement(Chat))
  act(() => revealConversation('s', 'a2', 'needle second'))
  act(() => apply({ type: 'chat-replace', sessionId: 's', items }))
  expect(container.textContent).toContain('1 of 1')
  expect(container.querySelector('[data-found]')?.getAttribute('data-message-id')).toBe(
    't:agent:u2'
  )
  await click(button(container, t('chat.find.next')))
  expect(container.textContent).toContain('1 of 1')
  expect(container.querySelector('[data-found]')?.getAttribute('data-message-id')).toBe(
    't:agent:u2'
  )
})

it('steps from the selected token match to the next substring match', async () => {
  stubScrollIntoView()
  const { container } = render(createElement(Chat))
  const mixed: ChatItem[] = [
    {
      kind: 'agent',
      id: 'a',
      turnId: 'one',
      content: [{ type: 'text', text: 'amber lighthouse' }]
    },
    { kind: 'agent', id: 'b', turnId: 'two', content: [{ type: 'text', text: 'lighthouse amber' }] }
  ]
  act(() => revealConversation('s', 'a', 'lighthouse amber'))
  act(() => apply({ type: 'chat-replace', sessionId: 's', items: mixed }))
  expect(container.textContent).toContain('1 of 2')
  await click(button(container, t('chat.find.next')))
  expect(container.textContent).toContain('2 of 2')
  expect(container.querySelector('[data-found]')?.getAttribute('data-message-id')).toBe('two:agent')
})

it('clears a failed open and opens Find with the query', async () => {
  mockMoly({
    openSession: async () => {
      throw new Error('Folder missing')
    }
  })
  await act(async () => revealConversation('s', 'a', 'needle'))
  expect(useMoly.getState().pendingReveal).toBeNull()
  expect(useMoly.getState().chatFind).toMatchObject({ sessionId: 's', query: 'needle' })
})
