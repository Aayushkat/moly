// @vitest-environment jsdom
import type { SessionConfigOption } from '@agentclientprotocol/sdk'
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { useMoly } from '../../src/renderer/src/store'
import { button, click, mockMoly, render, stubResizeObserver } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

const options: SessionConfigOption[] = [
  {
    id: 'model',
    type: 'select',
    category: 'model',
    name: 'Model',
    currentValue: 'opus',
    options: [
      { value: 'opus', name: 'Opus 5.5' },
      { value: 'sonnet', name: 'Sonnet' }
    ]
  },
  {
    id: 'effort',
    type: 'select',
    category: 'thought_level',
    name: 'Effort',
    currentValue: 'medium',
    options: [
      { value: 'medium', name: 'Medium' },
      { value: 'high', name: 'High' }
    ]
  }
]

beforeEach(() => {
  useMoly.setState(useMoly.getInitialState(), true)
  stubResizeObserver()
  mockMoly({})
})
afterEach(() => vi.unstubAllGlobals())

function chat(overrides: Parameters<typeof sessionOf>[1] = {}): ReturnType<typeof render> {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('s', { taskId: 'task', modelName: 'Saved model', ...overrides })]
  useMoly.setState({ state, options: { s: options } })
  return render(createElement(ChatView, { state, sessionId: 's' }))
}

it('shows model and effort only in the composer, never in the session header', () => {
  const { container } = chat()
  const picker = button(container, 'Model and effort')
  expect(picker.closest('.composer')).not.toBeNull()
  expect(picker.textContent).toBe('Opus 5.5·Medium')
  expect(container.textContent?.match(/Opus 5\.5/g)).toHaveLength(1)
  expect(container.textContent?.match(/Medium/g)).toHaveLength(1)
  act(() => useMoly.setState({ options: { s: [] } }))
  expect(picker.textContent).toBe('Saved model')
  expect(container.textContent?.match(/Saved model/g)).toHaveLength(1)
})

it('keeps model and effort switchable in the composer', async () => {
  const setOption = vi.fn(async () => {})
  mockMoly({ setOption })
  const { container } = chat()
  const picker = button(container, 'Model and effort')
  expect(picker.closest('.composer')).not.toBeNull()
  expect(picker.textContent).toBe('Opus 5.5·Medium')
  await click(picker)
  await click(button(container, 'Sonnet'))
  expect(setOption).toHaveBeenCalledWith('s', 'model', 'sonnet')
  await click(picker)
  await click(button(container, 'High'))
  expect(setOption).toHaveBeenCalledWith('s', 'effort', 'high')
})

it('shows no model or effort anywhere in a superseded chat without a composer', () => {
  const { container } = chat({ supersededBy: 'next' })
  expect(container.querySelector('.composer')).toBeNull()
  expect(container.querySelector('[aria-label="Model and effort"]')).toBeNull()
  for (const label of ['Opus 5.5', 'Saved model', 'Medium']) {
    expect(container.textContent).not.toContain(label)
  }
})

it('shows Waiting for connection instead of the raw connection error', () => {
  useMoly.setState({ errors: { s: 'API Error: fetch failed (ECONNRESET)' } })
  const { container } = chat({ status: 'queued', waitingForConnection: true })
  expect(container.querySelector('[role=status]')?.className).toContain('before:h-px')
  expect(container.textContent).toContain('Waiting for connection')
  expect(container.textContent).not.toContain('ECONNRESET')
  expect(container.querySelector('[role=alert]')).toBeNull()
})
