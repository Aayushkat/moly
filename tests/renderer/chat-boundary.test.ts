// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { button, click, get, mockMoly, render, stubResizeObserver } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

vi.mock(import('../../src/renderer/src/chat-thread'), async (original) => ({
  ...(await original()),
  threadConverter: () => () => [
    {
      id: 'notice',
      role: 'system',
      content: [
        { type: 'text', text: 'First' },
        { type: 'text', text: 'Second' }
      ]
    }
  ]
}))

beforeEach(() => stubResizeObserver())
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('shows a chat the runtime refuses as a card that closes it, and keeps it from reopening', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const forgetOpenedChat = vi.fn().mockResolvedValue(undefined)
  mockMoly({
    forgetOpenedChat,
    openSession: vi.fn().mockResolvedValue(undefined),
    getOptions: vi.fn().mockResolvedValue([]),
    getSessionIdentity: vi.fn().mockResolvedValue(null)
  })
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('broken', { taskId: 'task', removing: true })]
  useMoly.setState({
    ...useMoly.getInitialState(),
    state,
    chats: { broken: [] },
    selectedSessionId: 'broken'
  })

  const { container } = render(createElement(ChatView, { state, sessionId: 'broken' }))

  const card = get(container, 'div[role="alert"]')
  expect(card.textContent).toContain(t('chat.failed.title'))
  expect(card.textContent).toContain('System messages must have exactly one text message part.')
  expect(forgetOpenedChat).toHaveBeenCalledWith('broken')
  await click(button(container, t('chat.failed.close')))
  expect(useMoly.getState().selectedSessionId).toBeNull()
})
