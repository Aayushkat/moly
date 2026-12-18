// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import { select, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { get, render, stubResizeObserver, stubScrollIntoView } from '../fixtures/dom'
import { showStateWithChat } from '../fixtures/openable-chat'

vi.mock(import('../../src/renderer/src/sidebar-swipe'), async (original) => ({
  ...(await original()),
  useSidebarSwipe: () => {
    throw new Error('Sidebar order is inconsistent.')
  }
}))

beforeEach(() => {
  stubResizeObserver()
  stubScrollIntoView()
})
afterEach(() => vi.restoreAllMocks())

it('shows a sidebar that cannot be drawn as a card in its column, and leaves the board and chats working', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  showStateWithChat()

  const { container } = render(createElement(App))

  const card = get(container, 'div[role="alert"]')
  const main = get(container, 'main')
  expect(card.textContent).toContain(t('sidebar.failed.title'))
  expect(card.textContent).toContain(t('sidebar.failed.body'))
  expect(card.textContent).toContain('Sidebar order is inconsistent.')
  expect(card.nextElementSibling).toBe(main)
  expect(main.querySelector('div[role="alert"]')).toBeNull()
  expect(main.textContent).toContain(t('board.nothingNeedsYou'))

  act(() => select('chat'))
  expect(main.textContent).not.toContain(t('board.nothingNeedsYou'))
  expect(main.querySelector('textarea')).not.toBeNull()
  expect(main.querySelector('div[role="alert"]')).toBeNull()
  expect(card.isConnected).toBe(true)
})

it('shrinks the card to its glyph in the collapsed rail, and draws the full card again when the sidebar widens', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const state = showStateWithChat((draft) => {
    draft.settings.sidebarCollapsed = true
  })

  const { container } = render(createElement(App))

  const rail = get(container, 'div[role="alert"]')
  expect(rail.textContent).toBe('')
  expect(rail.getAttribute('aria-label')).toBe(t('sidebar.failed.title'))
  expect(rail.getAttribute('title')).toContain('Sidebar order is inconsistent.')

  act(() =>
    useMoly.setState({
      state: { ...state, settings: { ...state.settings, sidebarCollapsed: false } }
    })
  )
  expect(get(container, 'div[role="alert"]').textContent).toContain(t('sidebar.failed.title'))
})
