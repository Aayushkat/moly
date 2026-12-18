// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { otherRunningSessions } from '../../src/shared/sessions'
import type { Session } from '../../src/shared/types'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { apply, noteWarning, useMoly } from '../../src/renderer/src/store'
import { sessionOf, taskOf } from '../fixtures/session'
import { button, click, mockMoly, render } from '../fixtures/dom'
import { t } from '../../src/renderer/src/strings/t'

const initial = useMoly.getState()
const openSession = vi.fn(async () => {})
const current = sessionOf('selected', { taskId: 'task', name: 'Current', status: 'running' })
const first = sessionOf('first', {
  taskId: 'task',
  name: 'Fix login redirect',
  agent: 'codex',
  status: 'running'
})
const second = sessionOf('second', {
  taskId: 'task',
  name: 'Check login tests',
  agent: 'claude',
  status: 'running'
})
const elsewhere = sessionOf('elsewhere', { name: 'Other task', status: 'running' })

function Chat(): React.JSX.Element | null {
  const state = useMoly((store) => store.state)
  return state && createElement(ChatView, { state, sessionId: current.id })
}

function setup(sessions = [current, first, second, elsewhere]): void {
  apply({ type: 'state', state: { ...defaultState(), tasks: [taskOf('task')], sessions } })
  noteWarning(current.id, 'another-agent-active')
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    }
  )
  useMoly.setState(initial, true)
  vi.clearAllMocks()
  mockMoly({ openSession, getOptions: async () => [], getSessionIdentity: async () => null })
})

afterEach(() => vi.unstubAllGlobals())

it('shares a rule that excludes the current session, other tasks, and non-running sessions', () => {
  const sessions = [
    current,
    first,
    second,
    elsewhere,
    sessionOf('idle', { taskId: 'task', status: 'idle' }),
    sessionOf('error', { taskId: 'task', status: 'error' }),
    sessionOf('stopped', { taskId: 'task', status: 'stopped' }),
    sessionOf('queued', { taskId: 'task', status: 'queued' })
  ]
  expect(otherRunningSessions(sessions, 'task', current.id)).toEqual([first, second])
  expect(otherRunningSessions([current, elsewhere], 'task', current.id)).toEqual([])
})

it('names each other running session with its logo and explains the shared folder risk', () => {
  setup()
  const { container } = render(createElement(Chat))
  for (const [session, agent] of [
    [first, 'Codex'],
    [second, 'Claude']
  ] as const) {
    const link = button(container, session.name)
    expect(link.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(agent)
    expect(link.parentElement?.textContent).toContain(
      t('chat.anotherAgent', { name: session.name })
    )
  }
  expect(container.textContent).not.toContain(elsewhere.name)
})

it('opens a named session through the existing selection action', async () => {
  setup()
  const { container } = render(createElement(Chat))
  await click(button(container, first.name))
  expect(useMoly.getState().selectedSessionId).toBe(first.id)
  expect(openSession).toHaveBeenCalledWith(first.id)
})

it('updates the names as sessions start and stop, then removes the notice', () => {
  setup([current, first, { ...second, status: 'idle' }, elsewhere])
  const { container } = render(createElement(Chat))
  expect(container.textContent).toContain(first.name)
  expect(container.textContent).not.toContain(second.name)

  const update = (sessions: Session[]): void => {
    act(() =>
      apply({ type: 'state', state: { ...defaultState(), tasks: [taskOf('task')], sessions } })
    )
  }
  update([current, first, second, elsewhere])
  expect(button(container, second.name)).toBeDefined()

  update([current, { ...first, status: 'idle' }, second, elsewhere])
  expect(container.textContent).not.toContain(first.name)
  expect(button(container, second.name)).toBeDefined()

  update([current, { ...first, status: 'idle' }, { ...second, status: 'idle' }, elsewhere])
  expect(container.textContent).not.toContain('may change the same files')
  expect(useMoly.getState().warned).toEqual([])
})
