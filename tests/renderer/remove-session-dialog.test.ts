// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { RemoveSessionDialog } from '../../src/renderer/src/components/RemoveSessionDialog'
import { removalSummary } from '../../src/renderer/src/removal'
import { apply, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { sessionOf, taskOf } from '../fixtures/session'
import { button, click, mockMoly, render } from '../fixtures/dom'
import { NO_READ_ERRORS } from '../fixtures/cli-check'

const id = '12345678-1234-1234-1234-123456789abc'
function fixture(): ReturnType<typeof defaultState> {
  const state = defaultState()
  state.tasks = [taskOf('task', { title: 'Fix reports' })]
  state.sessions = [sessionOf('s', { taskId: 'task', accountId: 'account', acpSessionId: id })]
  return state
}
beforeEach(() => useMoly.setState(useMoly.getInitialState(), true))

it('names the session and task and omits optional lines for a plain account session', () => {
  const state = fixture()
  useMoly.setState({ state })
  const { container } = render(
    createElement(RemoveSessionDialog, { sessionId: 's', onClose: vi.fn() })
  )
  expect(container.textContent).toContain('New session · Fix reports')
  expect(container.textContent).toContain(t('remove.body'))
  expect(container.textContent).toContain(t('remove.undo'))
  for (const text of [
    t('remove.helpers'),
    t('remove.openElsewhere'),
    'archived sessions',
    'changed since'
  ]) {
    expect(container.textContent).not.toContain(text)
  }
})
it('summarizes archived sessions, helpers, unnamed logs and changed CLIs across the removal group', () => {
  const state = fixture()
  state.sessions.push(
    sessionOf('old', { supersededBy: 's', acpSessionId: '../bad' }),
    sessionOf('older', { supersededBy: 'old', acpSessionId: id }),
    sessionOf('helper', { spawnedBySessionId: 's' })
  )
  const check = {
    current: { claude: '2', codex: null, grok: null },
    readErrors: NO_READ_ERRORS,
    verified: state.cliVerified,
    state: 'unverified' as const,
    results: []
  }
  expect(removalSummary(state, state.sessions[0], [], check)).toMatchObject({
    previous: 2,
    helpers: true,
    hasLog: true,
    logUnnamed: 'Claude',
    unverified: 'Claude',
    openElsewhere: true
  })
  expect(removalSummary(state, state.sessions[1], [], check)).toMatchObject({
    previous: 0,
    hasLog: false,
    logUnnamed: 'Claude',
    openElsewhere: false
  })
  useMoly.setState({ state, cliCheck: check })
  const { container } = render(
    createElement(RemoveSessionDialog, { sessionId: 's', onClose: vi.fn() })
  )
  for (const text of [
    'Its archived sessions go too (2).',
    t('remove.helpers'),
    t('remove.logUnnamed', { agent: 'Claude' }),
    t('remove.unverified', { agent: 'Claude' }),
    t('remove.openElsewhere')
  ])
    expect(container.textContent).toContain(text)
})
it('a session with no agent log gets the body without it', () => {
  const state = fixture()
  state.sessions[0].acpSessionId = null
  useMoly.setState({ state })
  const { container } = render(
    createElement(RemoveSessionDialog, { sessionId: 's', onClose: vi.fn() })
  )
  expect(container.textContent).toContain(t('remove.bodyNoLog'))
  expect(container.textContent).not.toContain(t('remove.body'))
})
it('Cancel has focus; removal runs once, blocks dismissal, and survives the state event before success', async () => {
  const state = fixture()
  let finish: () => void = () => {}
  const removeSession = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = () => resolve()
      })
  )
  const onClose = vi.fn()
  mockMoly({ removeSession })
  useMoly.setState({ state, selectedSessionId: 's' })
  const { container } = render(createElement(RemoveSessionDialog, { sessionId: 's', onClose }))
  expect(document.activeElement).toBe(button(container, t('common.cancel')))
  await click(button(container, t('remove.confirm')))
  await click(button(container, t('remove.removing')))
  expect(removeSession).toHaveBeenCalledExactlyOnceWith('s')
  expect(button(container, t('common.cancel')).disabled).toBe(true)
  const cancel = new Event('cancel', { cancelable: true })
  act(() => container.querySelector('dialog')?.dispatchEvent(cancel))
  expect(cancel.defaultPrevented).toBe(true)
  expect(onClose).not.toHaveBeenCalled()
  act(() => apply({ type: 'state', state: { ...state, sessions: [] } }))
  expect(container.textContent).toContain('New session · Fix reports')
  await act(async () => finish())
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(useMoly.getState().selectedSessionId).toBeNull()
})
it('an error stays in the dialog and Remove tries again', async () => {
  useMoly.setState({ state: fixture() })
  const removeSession = vi
    .fn()
    .mockRejectedValueOnce(new Error('Cannot stop'))
    .mockResolvedValue(undefined)
  const onClose = vi.fn()
  mockMoly({ removeSession })
  const { container } = render(createElement(RemoveSessionDialog, { sessionId: 's', onClose }))
  await click(button(container, t('remove.confirm')))
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Cannot stop')
  expect(button(container, t('common.cancel')).disabled).toBe(false)
  expect(onClose).not.toHaveBeenCalled()
  await click(button(container, t('remove.confirm')))
  expect(removeSession).toHaveBeenCalledTimes(2)
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('counts only running and paused background work', () => {
  const state = fixture()
  const background = ['running', 'paused', 'completed'].map((status, index) => ({
    id: String(index),
    kind: 'task' as const,
    name: 'Task',
    taskType: 'shell',
    state: status,
    canStop: true,
    startedAt: null,
    usage: null,
    context: null
  }))
  expect(removalSummary(state, state.sessions[0], background, null).background).toBe(2)
  useMoly.setState({ state, background: { s: background } })
  const { container } = render(
    createElement(RemoveSessionDialog, { sessionId: 's', onClose: vi.fn() })
  )
  expect(container.textContent).toContain(t('remove.background', { count: 2 }))
})
it('Cancel dismisses without removing anything', async () => {
  useMoly.setState({ state: fixture() })
  const removeSession = vi.fn()
  const onClose = vi.fn()
  mockMoly({ removeSession })
  const { container } = render(createElement(RemoveSessionDialog, { sessionId: 's', onClose }))
  await click(button(container, t('common.cancel')))
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(removeSession).not.toHaveBeenCalled()
})
it('a Grok session with a token id has a log; one whose id is not a token is unnamed', () => {
  const state = fixture()
  state.aiAccounts.push({
    id: 'account',
    vendor: 'grok',
    configDir: '/grok',
    label: 'g',
    email: null,
    createdAt: ''
  })
  state.sessions = [
    sessionOf('g', {
      taskId: 'task',
      agent: 'grok',
      accountId: 'account',
      acpSessionId: 'grok_session-01'
    }),
    sessionOf('bad', {
      taskId: 'task',
      agent: 'grok',
      accountId: 'account',
      acpSessionId: '../x',
      supersededBy: 'g'
    })
  ]
  const summary = removalSummary(state, state.sessions[0], [], null)
  expect(summary.hasLog).toBe(true)
  expect(summary.logUnnamed).toBe('Grok')
})
