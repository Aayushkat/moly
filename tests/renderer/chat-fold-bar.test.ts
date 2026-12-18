// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { click, mockMoly, render, stubResizeObserver, stubScrollIntoView } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

function Chat(): React.JSX.Element | null {
  const state = useMoly((store) => store.state)
  return state && createElement(ChatView, { state, sessionId: 's' })
}

const text = (value: string): { type: 'text'; text: string } => ({ type: 'text', text: value })

beforeEach(() => {
  stubResizeObserver()
  stubScrollIntoView()
  mockMoly({
    openSession: async () => {},
    getOptions: async () => [],
    getSessionIdentity: async () => null
  })
})

function open(): ReturnType<typeof render> {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('s', { taskId: 'task' })]
  useMoly.setState(
    {
      ...useMoly.getInitialState(),
      state,
      chats: {
        s: [
          { kind: 'user', id: 'u1', turnId: 't1', content: [text('first question')] },
          { kind: 'agent', id: 'a1', turnId: 't1', content: [text('first answer')] },
          {
            kind: 'user',
            id: 'c1',
            turnId: 't2',
            origin: 'compact',
            process: 'handover',
            compactOutcome: { status: 'written' },
            content: [text('handover')]
          },
          { kind: 'agent', id: 'a2', turnId: 't2', content: [text('handover text')] },
          { kind: 'user', id: 'u2', turnId: 't3', content: [text('later question')] }
        ]
      }
    },
    true
  )
  return render(createElement(Chat))
}

function bar(view: ReturnType<typeof render>): HTMLButtonElement {
  const element = view.container.querySelector<HTMLButtonElement>('.fold-toggle')
  if (!element) throw new Error('No fold bar')
  return element
}

it('a block folded by Smart compact opens in place, and Fold closes it again', async () => {
  const view = open()
  expect(view.container.textContent).not.toContain('first question')
  expect(view.container.textContent).toContain('later question')
  expect(bar(view).textContent).toContain('Earlier · ')
  await click(bar(view))
  expect(view.container.textContent).toContain('first question')
  expect(useMoly.getState().openFolds.s).toEqual(['fold:earlier'])
  expect(bar(view).textContent).toContain(t('chat.fold.fold'))
  await click(bar(view))
  expect(view.container.textContent).not.toContain('first question')
  expect(useMoly.getState().openFolds.s).toEqual([])
})
