// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import type { FailedTurnAction } from '../../src/shared/types'
import {
  button,
  click,
  mockMoly,
  render,
  stubResizeObserver,
  stubScrollIntoView
} from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

const retryFailedTurn = vi.fn()

function Chat(): React.JSX.Element | null {
  const state = useMoly((store) => store.state)
  return state && createElement(ChatView, { state, sessionId: 's' })
}

beforeEach(() => {
  stubResizeObserver()
  stubScrollIntoView()
  retryFailedTurn.mockReset()
  mockMoly({
    openSession: async () => {},
    getOptions: async () => [],
    getSessionIdentity: async () => null,
    retryFailedTurn
  })
})

function open(action: FailedTurnAction | null): ReturnType<typeof render> {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [
    sessionOf('s', {
      taskId: 'task',
      status: 'error',
      acpSessionId: 'acp',
      failedTurn: action && { id: 'turn-1', action }
    })
  ]
  useMoly.setState({ ...useMoly.getInitialState(), state }, true)
  return render(createElement(Chat))
}

it.each(['resend', 'continue'] as const)('a failed turn to %s shows its button', (action) => {
  const view = open(action)
  expect(view.container.textContent).toContain(
    t(`chat.failedTurn.${action}.title`, { agent: 'Claude' })
  )
  expect(button(view.container, t(`chat.failedTurn.${action}.action`))).toBeTruthy()
})

it('a double click calls once and the button stays disabled until Moly answers', async () => {
  let answer: (receipt: object) => void = () => {}
  retryFailedTurn.mockReturnValue(new Promise((resolve) => (answer = resolve)))
  const view = open('resend')
  const resend = button(view.container, t('chat.failedTurn.resend.action'))
  await click(resend)
  await click(resend)
  expect(retryFailedTurn).toHaveBeenCalledTimes(1)
  expect(retryFailedTurn).toHaveBeenCalledWith('s', 'turn-1')
  expect(button(view.container, t('chat.failedTurn.resend.busy')).disabled).toBe(true)
  await act(async () => answer({}))
  expect(button(view.container, t('chat.failedTurn.resend.action')).disabled).toBe(false)
})

it('with no failed turn remembered the card has no button', () => {
  const view = open(null)
  expect(view.container.querySelector('[role="alert"]')).not.toBeNull()
  expect(view.container.querySelector('[role="alert"] button')).toBeNull()
})
