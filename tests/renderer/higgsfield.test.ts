// @vitest-environment jsdom
import { createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { AccountsPanel } from '../../src/renderer/src/components/AccountsPanel'
import { HiggsfieldAccounts } from '../../src/renderer/src/components/HiggsfieldAccounts'
import { McpAssignments } from '../../src/renderer/src/components/McpAssignments'
import { SpaceTools } from '../../src/renderer/src/components/SpaceTools'
import { McpServersEditor } from '../../src/renderer/src/components/McpServersEditor'
import type { HiggsfieldAccount } from '../../src/shared/types'
import { button, click, flush, get, mockMoly, render } from '../fixtures/dom'
import { t } from '../../src/renderer/src/strings/t'

const connection = (id: string, label: string, signedOut = false): HiggsfieldAccount => ({
  id,
  label,
  signedOut,
  createdAt: ''
})

it('lists Higgsfield in Settings → Accounts after Linear, each connection with its status', async () => {
  const state = defaultState()
  state.higgsfieldAccounts = [
    connection('a', 'artist@example.test'),
    connection('b', 'Higgsfield 2', true)
  ]
  mockMoly({
    checkAccounts: vi.fn(async () => []),
    higgsfieldStatus: async (id: string) => (id === 'a' ? 'connected' : 'signedOut')
  })
  const { container } = render(createElement(AccountsPanel, { state }))
  await flush()
  const groups = [...container.querySelectorAll('section[aria-label]')].map((section) =>
    section.getAttribute('aria-label')
  )
  expect(groups.slice(-3)).toEqual([t('linear.title'), t('jira.title'), t('higgsfield.title')])
  const rows = [...container.querySelectorAll('section[aria-label="Higgsfield"] li')]
  expect(rows.map((row) => row.textContent)).toEqual([
    expect.stringContaining(`artist@example.test${t('higgsfield.connected')}`),
    expect.stringContaining(`Higgsfield 2${t('higgsfield.signedOut')}`)
  ])
  expect(rows[0].textContent).not.toContain(t('accounts.signInAgain'))
  expect(button(rows[1], t('accounts.signInAgain'))).toBeTruthy()
  for (const row of rows) {
    expect(button(row, t('accounts.remove'))).toBeTruthy()
  }
})

it('shows none until a connection is added', () => {
  const { container } = render(createElement(HiggsfieldAccounts, { accounts: [] }))
  expect(container.textContent).toContain(t('higgsfield.empty'))
  expect(button(container, t('higgsfield.add'))).toBeTruthy()
})

it('adds a connection through the browser sign-in, cancels it and shows the reason', async () => {
  const signIn = Promise.withResolvers<void>()
  const addHiggsfieldAccount = vi.fn(() => signIn.promise)
  const cancelHiggsfieldSignIn = vi.fn(async () => {
    signIn.reject(new Error(t('higgsfield.cancelled')))
  })
  mockMoly({ addHiggsfieldAccount, cancelHiggsfieldSignIn })
  const { container } = render(createElement(HiggsfieldAccounts, { accounts: [] }))
  await click(button(container, t('higgsfield.add')))
  expect(addHiggsfieldAccount).toHaveBeenCalledWith()
  expect(container.querySelector('[role="status"]')?.textContent).toContain(t('higgsfield.waiting'))
  await click(button(container, t('common.cancel')))
  await flush()
  expect(cancelHiggsfieldSignIn).toHaveBeenCalledWith()
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(t('higgsfield.cancelled'))
  expect(button(container, t('higgsfield.add')).disabled).toBe(false)
})

it('shows a timed-out sign-in', async () => {
  mockMoly({
    addHiggsfieldAccount: async () => {
      throw new Error(t('higgsfield.timedOut'))
    }
  })
  const { container } = render(createElement(HiggsfieldAccounts, { accounts: [] }))
  await click(button(container, t('higgsfield.add')))
  await flush()
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(t('higgsfield.timedOut'))
})

it('shows the unreachable connection status and offers sign-in again', async () => {
  mockMoly({ higgsfieldStatus: async () => 'unreachable' })
  const { container } = render(
    createElement(HiggsfieldAccounts, { accounts: [connection('a', 'Higgsfield')] })
  )
  await flush()
  expect(container.querySelector('li')?.textContent).toContain(t('higgsfield.unreachable'))
  expect(button(container, t('accounts.signInAgain'))).toBeTruthy()
})

it('signs a connection in again and removes it after confirmation, by id only', async () => {
  const signInHiggsfieldAgain = vi.fn(async () => {})
  const removeHiggsfieldAccount = vi
    .fn<(id: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error(t('higgsfield.disconnectFailed')))
    .mockResolvedValue(undefined)
  mockMoly({
    signInHiggsfieldAgain,
    removeHiggsfieldAccount,
    higgsfieldStatus: async () => 'signedOut'
  })
  const { container } = render(
    createElement(HiggsfieldAccounts, { accounts: [connection('a', 'Higgsfield')] })
  )
  await flush()
  await click(button(container, t('accounts.signInAgain')))
  await flush()
  expect(signInHiggsfieldAgain).toHaveBeenCalledWith('a')
  await click(button(container, t('accounts.remove')))
  expect(container.textContent).toContain(t('higgsfield.removeConfirm'))
  expect(removeHiggsfieldAccount).not.toHaveBeenCalled()
  const confirm = container.querySelector<HTMLElement>('[role="group"]')
  if (!confirm) throw new Error('Missing confirmation')
  await click(button(confirm, t('accounts.remove')))
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    t('higgsfield.disconnectFailed')
  )
  await click(button(confirm, t('accounts.remove')))
  expect(removeHiggsfieldAccount).toHaveBeenCalledTimes(2)
  expect(removeHiggsfieldAccount).toHaveBeenLastCalledWith('a')
})

it('rereads a row status when its persisted signed-out flag changes', async () => {
  mockMoly({ higgsfieldStatus: async () => 'connected' })
  const view = render(
    createElement(HiggsfieldAccounts, { accounts: [connection('a', 'Higgsfield')] })
  )
  await flush()
  mockMoly({ higgsfieldStatus: async () => 'signedOut' })
  view.rerender(
    createElement(HiggsfieldAccounts, { accounts: [connection('a', 'Higgsfield', true)] })
  )
  await flush()
  expect(view.container.querySelector('li')?.textContent).toContain(t('higgsfield.signedOut'))
})

it('keeps manually configured Higgsfield rows removable without editing', async () => {
  const removeMcpServer = vi.fn(async () => {})
  mockMoly({ removeMcpServer })
  const server = {
    id: 'h',
    name: 'higgsfield',
    transport: 'http' as const,
    url: 'https://mcp.higgsfield.ai/mcp'
  }
  const state = defaultState()
  state.mcpServers = [server, { ...server, id: 'h2', name: 'duplicate' }]
  const { container } = render(createElement(McpServersEditor, { state }))
  expect(container.textContent?.split(t('mcp.notForAgents'))).toHaveLength(3)
  expect(container.textContent).toContain(server.url)
  await click(get(container, 'button[aria-expanded="false"]'))
  expect(container.querySelector('[role="switch"]')).toBeNull()
  expect(container.querySelector('[aria-label="Edit higgsfield"]')).toBeNull()
  await click(button(container, t('mcp.remove', { name: server.name })))
  expect(removeMcpServer).toHaveBeenCalledWith('h')
})

it('a hand-added Higgsfield server has no switch in a space or project', () => {
  const state = defaultState()
  state.mcpServers = [
    { id: 'h', name: 'higgsfield', transport: 'http', url: 'https://mcp.higgsfield.ai/mcp' }
  ]
  state.spaces[0].mcpServerIds = ['h']
  const space = state.spaces[0]
  const project = {
    id: 'p',
    spaceId: space.id,
    name: 'P',
    slug: 'p',
    repoPath: '/repo',
    secrets: [],
    overrides: {}
  }
  mockMoly({ listPlugins: async () => [] })
  for (const node of [
    createElement(SpaceTools, { state, space }),
    createElement(McpAssignments, { state, space, project })
  ]) {
    const { container } = render(node)
    expect(container.textContent).toContain(t('mcp.notForAgents'))
    expect(container.querySelector('[role="switch"]')).toBeNull()
  }
})
