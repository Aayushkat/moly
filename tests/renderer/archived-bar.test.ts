// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import {
  button,
  click,
  mockMoly,
  render,
  stubResizeObserver,
  stubScrollIntoView
} from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

const restoreSession = vi.fn(async () => {})

function Chat(): React.JSX.Element | null {
  const state = useMoly((store) => store.state)
  return state && createElement(ChatView, { state, sessionId: 's' })
}

beforeEach(() => {
  stubResizeObserver()
  stubScrollIntoView()
  restoreSession.mockClear()
  mockMoly({
    openSession: async () => {},
    getOptions: async () => [],
    getSessionIdentity: async () => null,
    restoreSession
  })
})

function open(archivedAt: string | null): ReturnType<typeof render> {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('s', { taskId: 'task', archivedAt })]
  useMoly.setState({ ...useMoly.getInitialState(), state }, true)
  return render(createElement(Chat))
}

it('an archived session shows a restore bar in place of the composer, and only Restore restores', async () => {
  const view = open('2026-11-10T12:00:00Z')
  expect(view.container.querySelector('textarea')).toBeNull()
  expect(view.container.textContent).toContain(t('chat.archivedBar'))
  expect(restoreSession).not.toHaveBeenCalled()
  await click(button(view.container, t('sidebar.restore')))
  expect(restoreSession).toHaveBeenCalledWith('s')
})

it('a live session shows the composer and no restore bar', () => {
  const view = open(null)
  expect(view.container.querySelector('textarea')).not.toBeNull()
  expect(view.container.textContent).not.toContain(t('chat.archivedBar'))
})
