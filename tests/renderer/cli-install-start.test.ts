// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { AccountsPanel } from '../../src/renderer/src/components/AccountsPanel'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { apply, startAccountLogin, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import type { CliCheck } from '../../src/shared/types'
import { NO_READ_ERRORS } from '../fixtures/cli-check'
import { button, click, mockMoly, render, stubResizeObserver } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

const missingCodex: CliCheck = {
  current: { claude: '2.1.4', codex: null, grok: null },
  readErrors: NO_READ_ERRORS,
  verified: { claude: null, codex: null },
  state: 'unverified',
  results: []
}
const foundCodex: CliCheck = {
  ...missingCodex,
  current: { ...missingCodex.current, codex: '0.62' }
}
const session = sessionOf('s1', { taskId: 'task', agent: 'codex', status: 'error' })

function Chat(): React.JSX.Element | null {
  const state = useMoly((store) => store.state)
  return state && createElement(ChatView, { state, sessionId: session.id })
}

function failedChat(check: CliCheck, acpSessionId: string | null = null): HTMLDivElement {
  act(() => {
    apply({ type: 'cli-check', check })
    apply({
      type: 'state',
      state: {
        ...defaultState(),
        tasks: [taskOf('task')],
        sessions: [{ ...session, acpSessionId }]
      }
    })
  })
  act(() => useMoly.setState({ errors: { [session.id]: notFound } }))
  return render(createElement(Chat)).container
}

const notFound = t('errors.notFoundOnPath', { bin: 'codex' })
const initial = useMoly.getState()
const installCli = vi.fn(async () => {})
const restartSession = vi.fn(async () => {})

beforeEach(() => {
  stubResizeObserver()
  useMoly.setState(initial, true)
  vi.clearAllMocks()
  mockMoly({
    platform: 'windows',
    installCli,
    restartSession,
    openSession: async () => {},
    getOptions: async () => [],
    getSessionIdentity: async () => null,
    checkAccounts: async () => []
  })
})

afterEach(() => vi.unstubAllGlobals())

it('installs the missing CLI from a chat that never started, then starts it again', async () => {
  const container = failedChat(missingCodex)
  expect(() => button(container, t('cliInstall.startAgain'))).toThrow()
  await click(button(container, t('cliInstall.install')))
  expect(installCli).toHaveBeenCalledWith('codex')
  act(() => apply({ type: 'cli-check', check: foundCodex }))
  expect(container.textContent).toContain('0.62')
  await click(button(container, t('cliInstall.startAgain')))
  expect(restartSession).toHaveBeenCalledWith(session.id)
  act(() => useMoly.setState({ errors: { [session.id]: 'Not signed in' } }))
  expect(() => button(container, t('cliInstall.startAgain'))).toThrow()
})

it('offers no Install when the chat failed with its CLI found or after it started', () => {
  expect(() => button(failedChat(foundCodex), t('cliInstall.install'))).toThrow()
  expect(() => button(failedChat(missingCodex, 'acp-1'), t('cliInstall.install'))).toThrow()
})

it('installs the missing CLI from a refused sign-in, then signs in again with the same name', async () => {
  const start = vi.fn(async () => {
    throw new Error(notFound)
  })
  mockMoly({
    platform: 'windows',
    installCli,
    startAccountLogin: start,
    checkAccounts: async () => []
  })
  act(() => apply({ type: 'cli-check', check: missingCodex }))
  const { container } = render(createElement(AccountsPanel, { state: defaultState() }))
  await act(async () => startAccountLogin('codex', { label: 'Work' }))
  expect(useMoly.getState().appError).toBeNull()
  expect(container.querySelector('[role=alert]')?.textContent).toContain(notFound)
  await click(button(container, t('cliInstall.install')))
  expect(installCli).toHaveBeenCalledWith('codex')
  act(() => apply({ type: 'cli-check', check: foundCodex }))
  await click(button(container, t('cliInstall.signIn')))
  expect(start).toHaveBeenLastCalledWith('codex', { label: 'Work' })
})

it('keeps a waiting sign-in when a second start is refused, even with the CLI missing', async () => {
  mockMoly({
    platform: 'windows',
    startAccountLogin: async () => {
      throw new Error(notFound)
    }
  })
  act(() => {
    apply({ type: 'cli-check', check: missingCodex })
    apply({ type: 'login-status', loginId: 'l1', status: 'waiting' })
  })
  await act(async () => startAccountLogin('codex', {}))
  expect(useMoly.getState().accountLogin).toMatchObject({ loginId: 'l1', status: 'waiting' })
  expect(useMoly.getState().appError).toBe(notFound)
})
