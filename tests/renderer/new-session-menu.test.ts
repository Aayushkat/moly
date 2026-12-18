// @vitest-environment jsdom
import { t } from '../../src/renderer/src/strings/t'
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { startState, startLimits } from '../fixtures/start-accounts'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { NewSessionMenu } from '../../src/renderer/src/components/NewSessionMenu'
import { apply, useMoly } from '../../src/renderer/src/store'
import { sessionOf, taskOf } from '../fixtures/session'
import { button, click, get, mockMoly, render } from '../fixtures/dom'

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'showPopover', {
    configurable: true,
    value: vi.fn()
  })
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-14T00:00:00Z'))
  useMoly.setState(useMoly.getInitialState(), true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    }
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('selects the new empty chat and focuses its composer while the agent is starting', async () => {
  const state = startState()
  const task = taskOf('task', { projectId: 'p' })
  const session = sessionOf('new', { taskId: task.id, acpSessionId: null })
  state.tasks = [task]
  const createSession = vi.fn(async () => {
    apply({ type: 'state', state: { ...state, sessions: [session] } })
    return { session }
  })
  const sendPrompt = vi.fn(async () => ({ queued: true }))
  mockMoly({
    createSession,
    sendPrompt,
    getOptions: async () => [],
    getSessionIdentity: async () => null
  })
  apply({ type: 'state', state })
  const menuProps = { task, className: '', buttonClassName: '', children: '+' }
  function View(): React.JSX.Element {
    const current = useMoly((store) => store.state)
    const selected = useMoly((store) => store.selectedSessionId)
    return createElement(
      'div',
      null,
      createElement(NewSessionMenu, menuProps),
      current &&
        selected &&
        createElement(ChatView, { key: selected, state: current, sessionId: selected })
    )
  }
  const { container } = render(createElement(View))
  await click(button(container, 'New session in task'))
  await click(get(container, 'button[role=menuitem]'))
  expect(createSession).toHaveBeenCalledWith({ taskId: task.id, agent: 'claude', accountId: 'a' })
  expect(useMoly.getState().selectedSessionId).toBe(session.id)
  const composer = get(container, 'textarea')
  expect(document.activeElement).toBe(composer)
  expect(composer.disabled).toBe(false)
  expect(composer.value).toBe('')
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    if (!setter) throw new Error('Missing textarea setter')
    setter.call(composer, 'Ready when you are')
    composer.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click(button(container, 'Send'))
  expect(sendPrompt).toHaveBeenCalledWith(session.id, 'Ready when you are', [])
  expect(composer.value).toBe('')
  act(() =>
    apply({
      type: 'session-status',
      sessionId: session.id,
      status: 'error',
      error: 'Agent process exited (code 1)'
    })
  )
  expect(useMoly.getState().selectedSessionId).toBe(session.id)
  expect(container.textContent).toContain("Claude didn't start")
  expect(container.textContent).toContain('Agent process exited (code 1)')
})

it('shows the best account under the agent and starts on an explicitly chosen alternative', async () => {
  const state = startState()
  const task = taskOf('task', { projectId: 'p' })
  const createSession = vi.fn(async () => ({ session: sessionOf('new') }))
  mockMoly({ createSession })
  useMoly.setState({ state, limits: startLimits() })
  const menuProps = { task, className: '', buttonClassName: '', children: '+' }
  const { container } = render(createElement(NewSessionMenu, menuProps))
  await click(button(container, 'New session in task'))
  expect(get(container, 'button[role="menuitem"]').textContent).toContain('B · 70% left')
  await click(button(container, 'Other accounts for Claude'))
  expect(
    button(container, 'Other accounts for Claude')
      .querySelector('svg')
      ?.classList.contains('rotate-90')
  ).toBe(true)
  expect(container.textContent).not.toContain('Best')
  const alternative = [
    ...container.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')
  ].find((b) => b.textContent?.includes('A · 0% left'))
  expect(alternative).toBeDefined()
  if (!alternative) throw new Error('Missing alternative')
  await click(alternative)
  expect(createSession).toHaveBeenCalledWith({ taskId: 'task', agent: 'claude', accountId: 'a' })
})

it('lists a frozen account grey and never picks it as the best', async () => {
  const state = startState()
  state.aiAccounts[1].freeze = { spaceId: null, until: null }
  const task = taskOf('task', { projectId: 'p' })
  const createSession = vi.fn(async () => ({ session: sessionOf('new') }))
  mockMoly({ createSession })
  useMoly.setState({ state, limits: startLimits() })
  const menuProps = { task, className: '', buttonClassName: '', children: '+' }
  const { container } = render(createElement(NewSessionMenu, menuProps))
  await click(button(container, 'New session in task'))
  expect(get(container, 'button[role="menuitem"]').textContent).toContain('A · 0% left')
  await click(button(container, 'Other accounts for Claude'))
  const frozen = [...container.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')].find(
    (b) => b.textContent?.includes(t('limits.freeze.frozen'))
  )
  expect(frozen?.disabled).toBe(true)
  await click(get(container, 'button[role="menuitem"]'))
  expect(createSession).toHaveBeenCalledWith({ taskId: 'task', agent: 'claude', accountId: 'a' })
})

it('disables Grok without an account and explains why', async () => {
  useMoly.setState({ state: startState() })
  const props = {
    task: taskOf('task', { projectId: 'p' }),
    className: '',
    buttonClassName: '',
    children: '+',
    opensRight: true
  }
  const { container } = render(createElement(NewSessionMenu, props))
  await click(button(container, 'New session in task'))
  const grok = [...container.querySelectorAll<HTMLButtonElement>('button[role=menuitem]')].find(
    (row) => row.textContent?.includes('Grok')
  )
  expect(grok?.disabled).toBe(true)
  expect(grok?.querySelector('.agent-logo')?.hasAttribute('title')).toBe(false)
  expect(grok?.title).toBe(t('newTask.noAccount', { agent: 'Grok' }))
  expect(grok?.className).toContain('disabled:opacity-50')
  const createSession = vi.fn()
  mockMoly({ createSession })
  await act(async () =>
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }))
  )
  expect(createSession).not.toHaveBeenCalled()
})

it('opens in the top layer with a localized heading', async () => {
  useMoly.setState({ state: startState() })
  const props = {
    task: taskOf('task', { projectId: 'p' }),
    className: '',
    buttonClassName: '',
    children: '+',
    opensRight: true
  }
  const { container } = render(createElement(NewSessionMenu, props))
  await click(button(container, 'New session in task'))
  const menu = get(container, 'div[role=menu]')
  expect(menu.getAttribute('popover')).toBe('manual')
  expect(menu.showPopover).toHaveBeenCalled()
  expect(menu.textContent).toContain('New session in “task”')
  expect(menu.getAttribute('aria-label')).toBe(t('newSession.title', { task: 'task' }))
  expect(menu.querySelectorAll('.agent-logo')).toHaveLength(3)
  expect(menu.querySelector('.new-session-details')?.textContent).toContain('Claude')
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  expect(container.querySelector('[role=menu]')).toBeNull()
})

it.each(['input', 'textarea', 'select', 'div'] as const)(
  'ignores agent shortcuts typed in a %s',
  async (tag) => {
    const createSession = vi.fn()
    mockMoly({ createSession })
    useMoly.setState({ state: startState() })
    const props = {
      task: taskOf('task', { projectId: 'p' }),
      className: '',
      buttonClassName: '',
      children: '+'
    }
    const { container } = render(createElement(NewSessionMenu, props))
    await click(button(container, 'New session in task'))
    const entry = document.createElement(tag)
    if (tag === 'div') Object.defineProperty(entry, 'isContentEditable', { value: true })
    container.append(entry)
    const event = new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true })
    await act(async () => entry.dispatchEvent(event))
    expect(createSession).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
    expect(container.querySelector('[role=menu]')).not.toBeNull()
  }
)

it.each(['1', '2', '3'])('key %s picks its agent only while open', async (key) => {
  const state = startState()
  state.aiAccounts.push({ ...state.aiAccounts[0], id: 'g', vendor: 'grok' })
  state.spaces[0].identity.grokAccountId = 'g'
  const createSession = vi.fn(async () => ({ session: sessionOf('new') }))
  mockMoly({ createSession })
  useMoly.setState({ state, limits: startLimits() })
  const props = {
    task: taskOf('task', { projectId: 'p' }),
    className: '',
    buttonClassName: '',
    children: '+'
  }
  const { container } = render(createElement(NewSessionMenu, props))
  const press = async (): Promise<void> => {
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    })
  }
  await press()
  expect(createSession).not.toHaveBeenCalled()
  await click(button(container, 'New session in task'))
  await press()
  expect(createSession).toHaveBeenCalledWith(
    expect.objectContaining({
      agent: ['claude', 'codex', 'grok'][Number(key) - 1],
      ...(key === '1' ? { accountId: 'b' } : {})
    })
  )
  await press()
  expect(createSession).toHaveBeenCalledTimes(1)
})

it('expands alternative accounts best first with usage rings without dismissing the menu', async () => {
  const state = startState()
  state.aiAccounts.push({ ...state.aiAccounts[0], id: 'c', label: 'C' })
  state.spaces[0].identity.claudeAccountIds.push('c')
  const limits = startLimits()
  limits.push({ ...limits[1], accountId: 'c', weekly: { usedPct: 50, resetsAt: null } })
  useMoly.setState({ state, limits })
  const props = {
    task: taskOf('task', { projectId: 'p' }),
    className: '',
    buttonClassName: '',
    children: '+'
  }
  const { container } = render(createElement(NewSessionMenu, props))
  await click(button(container, 'New session in task'))
  const expand = button(container, 'Other accounts for Claude')
  act(() => expand.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
  await click(expand)
  const alternatives = [...container.querySelectorAll('.new-session-alternative')]
  expect(alternatives.map((row) => row.textContent)).toEqual(['C · 50% left', 'A · 0% left'])
  expect(alternatives.every((row) => row.querySelector('svg'))).toBe(true)
})

it.each([
  ['orchestrator.handOver.action', false],
  ['orchestrator.handOver.built', true]
] as const)(
  '%s opens the hand-over dialog for the latest session when none of the task is open',
  async (item, built) => {
    const handToOrchestrator = vi.fn(async () => {})
    mockMoly({ handToOrchestrator })
    const state = startState()
    const task = taskOf('task', { projectId: 'p', title: 'Plan features', branch: 'moly/plan' })
    state.tasks = [task]
    state.sessions = [
      sessionOf('older', {
        taskId: task.id,
        name: 'Older talk',
        lastActiveAt: '2026-11-01T00:00:00Z'
      }),
      sessionOf('latest', {
        taskId: task.id,
        name: 'Sign in again',
        lastActiveAt: '2026-11-10T00:00:00Z'
      }),
      sessionOf('elsewhere', { taskId: 'other' })
    ]
    useMoly.setState({ state, selectedSessionId: 'elsewhere' })
    const props = { task, className: '', buttonClassName: '', children: '+', canHandOver: true }
    const { container } = render(createElement(NewSessionMenu, props))
    await click(button(container, t('sidebar.addSession', { task: 'Plan features' })))
    await click(button(container, t(item)))
    const dialog = get(container, 'dialog')
    expect(dialog.textContent).toContain('Plan features · moly/plan')
    expect(dialog.textContent).toContain(
      t('orchestrator.handOver.dialog.sessionBody', { session: 'Sign in again' })
    )
    await click(button(container, t('orchestrator.handOver.dialog.confirmSession')))
    expect(handToOrchestrator).toHaveBeenCalledWith('latest', 'session', built)
  }
)
