// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import type { AgentTurn } from '../../src/shared/checkpoint'
import { Replies } from '../../src/renderer/src/components/frontend/Replies'
import { apply, useMoly } from '../../src/renderer/src/store'
import { button, click, mockMoly, render } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

const turn: AgentTurn = {
  id: 'turn',
  taskId: 'task',
  sessionId: 'front',
  frontend: true,
  startedAt: '',
  endedAt: null,
  before: 'before',
  after: null,
  files: [],
  tooMany: null,
  notCovered: [],
  overlap: [],
  alongside: [],
  reply: '',
  stopReason: null,
  error: null,
  revertedAt: null,
  revertedTo: null,
  restore: null
}

const sessions = [sessionOf('front', { taskId: 'task' })]
const tasks = [taskOf('task')]

afterEach(() => act(() => useMoly.setState({ state: null, frontendConsole: {} })))

it('keeps errors received before the reply attached to that reply and sends only on click', async () => {
  const sendConsoleErrors = vi.fn(async () => ({}))
  mockMoly({ sendConsoleErrors })
  useMoly.setState({ state: { ...defaultState(), sessions, tasks, agentTurns: [turn] } })
  apply({
    type: 'frontend-console',
    window: { sessionId: 'front', operation: { kind: 'batch', turnId: 'turn' }, errors: ['during'] }
  })
  const view = render(createElement(Replies, { sessionId: 'front' }))
  expect(view.container.textContent).not.toContain('during')
  view.unmount()
  useMoly.setState({
    state: {
      ...defaultState(),
      tasks,
      sessions,
      agentTurns: [{ ...turn, endedAt: 'done', reply: 'Edited.' }]
    }
  })
  const done = render(createElement(Replies, { sessionId: 'front' }))
  expect(done.container.querySelector('li')?.textContent).toContain('during')
  expect(sendConsoleErrors).not.toHaveBeenCalled()
  await click(button(done.container, 'Send to agent'))
  expect(sendConsoleErrors).toHaveBeenCalledExactlyOnceWith('front')
})

it('shows edit errors even without batch replies and dismisses without sending', async () => {
  const dismissConsoleErrors = vi.fn(async () => {})
  mockMoly({ dismissConsoleErrors })
  useMoly.setState({ state: { ...defaultState(), sessions, tasks } })
  apply({
    type: 'frontend-console',
    window: {
      sessionId: 'front',
      operation: { kind: 'edit', editId: 'edit' },
      errors: ['after-apply']
    }
  })
  const view = render(createElement(Replies, { sessionId: 'front' }))
  expect(view.container.textContent).toContain('Console errors after the edit')
  expect(view.container.textContent).toContain('after-apply')
  await click(button(view.container, 'Dismiss'))
  expect(dismissConsoleErrors).toHaveBeenCalledExactlyOnceWith('front')
})
