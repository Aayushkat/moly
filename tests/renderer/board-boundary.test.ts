// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import App from '../../src/renderer/src/App'
import { showBoardPage, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import {
  button,
  click,
  get,
  mockMoly,
  render,
  stubResizeObserver,
  stubScrollIntoView
} from '../fixtures/dom'
import { showStateWithChat } from '../fixtures/openable-chat'

const boardFailure = vi.hoisted(() => ({ active: true }))

vi.mock(import('../../src/renderer/src/board-menu'), async (original) => {
  const actual = await original()
  return {
    ...actual,
    boardContent: (...args: Parameters<typeof actual.boardContent>) => {
      if (boardFailure.active) throw new Error('Board model is inconsistent.')
      return actual.boardContent(...args)
    }
  }
})

beforeEach(() => {
  boardFailure.active = true
  stubResizeObserver()
  stubScrollIntoView()
})
afterEach(() => vi.restoreAllMocks())

it('shows a board that cannot be drawn as a card, and leaves the sidebar able to open a chat', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const state = showStateWithChat()

  const { container } = render(createElement(App))

  const card = get(container, 'div[role="alert"]')
  expect(card.textContent).toContain(t('board.failed.title'))
  expect(card.textContent).toContain(t('board.failed.body'))
  expect(card.textContent).toContain('Board model is inconsistent.')
  await click(button(container, state.spaces[0].name))
  expect(useMoly.getState().selectedSessionId).toBe('chat')
  expect(container.querySelector('div[role="alert"]')).toBeNull()
})

it('draws the board again when another board page is chosen', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mockMoly({})
  useMoly.setState({ ...useMoly.getInitialState(), state: defaultState() })

  const { container } = render(createElement(App))
  expect(get(container, 'div[role="alert"]').textContent).toContain(t('board.failed.title'))

  boardFailure.active = false
  act(() => showBoardPage('idle'))
  expect(container.querySelector('div[role="alert"]')).toBeNull()
})
