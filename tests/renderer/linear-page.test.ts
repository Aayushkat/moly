// @vitest-environment jsdom
import { COPY_FEEDBACK_MS } from '../../src/renderer/src/hooks'
import { t } from '../../src/renderer/src/strings/t'
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import type { TicketSourceSetup } from '../../src/shared/types'
import { LinearPage } from '../../src/renderer/src/components/LinearPage'
import { SpacePage } from '../../src/renderer/src/components/settings/SpacePage'
import { SettingsTitle } from '../../src/renderer/src/components/SettingsTitle'
import { useMoly } from '../../src/renderer/src/store'
import { render, button, click, mockMoly, flush, rowButton } from '../fixtures/dom'

const setup: TicketSourceSetup = {
  account: 'linear',
  key: { status: 'passed', message: 'Key accepted' },
  tickets: { status: 'passed', message: 'Two tickets', count: 2 },
  ready: true
}
const state = defaultState()
const space = state.spaces[0]
state.projects = [
  {
    id: 'p',
    spaceId: space.id,
    name: 'Project',
    slug: 'p',
    repoPath: '/repo',
    secrets: [],
    overrides: {}
  }
]
const mount = (): ReturnType<typeof render> => render(createElement(LinearPage, { state, space }))
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {
    throw new Error('Promise not initialized')
  }
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
function promptRow(container: HTMLElement, title: string): HTMLButtonElement {
  const row = [...container.querySelectorAll('button')].find((button) =>
    button.textContent?.startsWith(title)
  )
  if (!row) throw new Error(`Prompt row not found: ${title}`)
  return row
}
beforeEach(() => {
  state.mcpServers = [
    {
      id: 'linear-server',
      name: 'linear',
      transport: 'http',
      url: 'https://mcp.linear.app/mcp',
      headerSecretRef: 'ref-1'
    }
  ]
  space.mcpServerIds = ['linear-server']
  vi.useFakeTimers()
  mockMoly({
    listPlugins: vi.fn().mockResolvedValue([]),
    linearSetup: vi.fn().mockResolvedValue(setup)
  })
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) }
  })
})
afterEach(() => vi.useRealTimers())
it('renders two steps, messages and Ready with status glyphs', async () => {
  const view = mount()
  expect(view.container.querySelectorAll('[aria-label="Running"]')).toHaveLength(2)
  await flush()
  for (const text of [
    '1. Linear connection',
    '2. Tickets in New worktree',
    'Key accepted',
    'Two tickets',
    'Ready'
  ])
    expect(view.container.textContent).toContain(text)
  expect(view.container.querySelectorAll('[aria-label="Done"]')).toHaveLength(3)
  expect(view.container.textContent).not.toMatch(/Agent skill|Check again|Install/)
})
it('shows failed and pending checks without Ready', async () => {
  vi.mocked(window.moly.linearSetup).mockResolvedValue({
    ...setup,
    ready: false,
    key: { status: 'failed', message: 'Rejected key' },
    tickets: { status: 'pending', message: 'Waiting', count: null }
  })
  const view = mount()
  await flush()
  expect(view.container.textContent).not.toContain('Ready')
  expect(view.container.querySelector('[role="alert"]')?.textContent).toBe('Rejected key')
  expect(view.container.querySelector('[aria-label="Error"]')).not.toBeNull()
  expect(view.container.querySelector('[aria-label="Idle"]')).not.toBeNull()
})
it('shows a rejected check with idle rows', async () => {
  vi.mocked(window.moly.linearSetup).mockRejectedValue(new Error('Check failed'))
  const view = mount()
  await flush()
  expect(view.container.querySelector('[role="alert"]')?.textContent).toBe('Check failed')
  expect(view.container.querySelectorAll('[aria-label="Idle"]')).toHaveLength(2)
})
it('ignores checks after unmount', async () => {
  const pending = deferred<TicketSourceSetup>()
  vi.mocked(window.moly.linearSetup).mockReturnValue(pending.promise)
  const view = mount()
  view.unmount()
  await act(async () => pending.resolve(setup))
  expect(view.container.textContent).toBe('')
})
it('opens a ticket task for this space and disables the shortcut without a project', async () => {
  const view = mount()
  await flush()
  await click(button(view.container, 'New worktree from ticket'))
  expect(useMoly.getState().newTask).toEqual({ projectId: null, from: 'ticket', spaceId: space.id })
  view.rerender(createElement(LinearPage, { state: { ...state, projects: [] }, space }))
  const shortcut = button(view.container, 'New worktree from ticket')
  expect(shortcut.disabled).toBe(true)
  expect(shortcut.title).toBe('Add a project to this space first')
})
it('copies all four prompts, shows success only after resolution and clears feedback after the feedback duration', async () => {
  const view = mount()
  await flush()
  for (const title of [
    'Sum up the ticket',
    'Report progress',
    'Advance the status',
    'Link the pull request'
  ]) {
    const row = promptRow(view.container, title)
    const text = row.querySelector('[title]')?.getAttribute('title')
    const pending = deferred<void>()
    vi.mocked(navigator.clipboard.writeText).mockReturnValueOnce(pending.promise)
    await click(row)
    expect(row.textContent).not.toContain(t('header.copied'))
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith(text)
    await act(async () => pending.resolve())
    expect(row.textContent).toContain(t('header.copied'))
    act(() => vi.advanceTimersByTime(COPY_FEEDBACK_MS))
    expect(row.textContent).not.toContain(t('header.copied'))
  }
  vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error('Denied'))
  await click(promptRow(view.container, 'Sum up the ticket'))
  expect(view.container.querySelector('[role="alert"]')?.textContent).toBe('Could not copy')
})
it('clears copy timers on next click and on unmount', async () => {
  const view = mount()
  await flush()
  await click(promptRow(view.container, 'Sum up the ticket'))
  expect(vi.getTimerCount()).toBe(1)
  const pending = deferred<void>()
  vi.mocked(navigator.clipboard.writeText).mockReturnValueOnce(pending.promise)
  await click(promptRow(view.container, 'Report progress'))
  expect(vi.getTimerCount()).toBe(0)
  await act(async () => pending.resolve())
  expect(promptRow(view.container, 'Report progress').textContent).toContain(t('header.copied'))
  view.unmount()
  expect(vi.getTimerCount()).toBe(0)
})
it('opens the Linear view from space settings and titles it for the space', async () => {
  const view = render(createElement(SpacePage, { state, space }))
  await click(rowButton(view.container, t('linear.title'), t('spaceTools.setUp')))
  expect(useMoly.getState()).toMatchObject({ settingsView: 'linear', settingsSpaceId: space.id })
  const singleTitle = render(createElement(SettingsTitle, { state }))
  expect(singleTitle.container.textContent).toBe(`${space.name} · Linear`)
  const multiple = { ...state, spaces: [space, { ...space, id: 'other' }] }
  view.rerender(createElement(SpacePage, { state: multiple, space }))
  await click(rowButton(view.container, t('linear.title'), t('spaceTools.setUp')))
  expect(useMoly.getState()).toMatchObject({ settingsView: 'linear', settingsSpaceId: space.id })
  const title = render(
    createElement(SettingsTitle, {
      state: { ...state, spaces: [space, { ...space, id: 'other' }] }
    })
  )
  expect(title.container.textContent).toBe(`${space.name} · Linear`)
})

it('does not start a feedback timer when a clipboard write finishes after unmount', async () => {
  const pending = deferred<void>()
  vi.mocked(navigator.clipboard.writeText).mockReturnValueOnce(pending.promise)
  const view = mount()
  await flush()
  await click(promptRow(view.container, 'Sum up the ticket'))
  view.unmount()
  await act(async () => pending.resolve())
  expect(vi.getTimerCount()).toBe(0)
})

it('shows disconnected status with a link to the space Identity and no sign-in or key form', async () => {
  vi.mocked(window.moly.linearSetup).mockResolvedValue({
    ...setup,
    ready: false,
    account: null,
    key: { status: 'pending', message: t('linear.key.none') }
  })
  const view = mount()
  await flush()
  expect(view.container.textContent).toContain('Linear is not connected')
  expect(view.container.querySelector('input')).toBeNull()
  expect(view.container.textContent).not.toMatch(/Connect Linear|Reconnect|Disconnect/)
  await click(button(view.container, t('ticketSource.identity')))
  expect(useMoly.getState()).toMatchObject({
    settingsView: 'general',
    settingsSpaceId: space.id,
    settingsFocus: 'identity'
  })
})
