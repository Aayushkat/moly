// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { createSpace } from '../../src/main/spaces'
import App from '../../src/renderer/src/App'
import { SpaceTools } from '../../src/renderer/src/components/SpaceTools'
import { openSettings, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import type { AppState, InstalledPlugin } from '../../src/shared/types'
import {
  button,
  click,
  flush,
  get,
  mockMoly,
  render,
  stubResizeObserver,
  stubScrollIntoView,
  rowButton
} from '../fixtures/dom'

vi.mock('../../src/renderer/src/components/Board', () => ({
  Board: () => null,
  NewTaskButton: () => null
}))

function toolsState(): AppState {
  const state = defaultState()
  createSpace(state, 'Work', { icon: 'paw', color: 8 }).id = 'work'
  state.mcpServers = [
    { id: 'docs', name: 'docs', transport: 'http', url: 'https://docs.example/mcp' },
    { id: 'fs', name: 'fs', transport: 'stdio', command: 'fs-server' }
  ]
  state.linearAccounts = [
    { id: 'lin', label: 'acme', email: null, secretRef: 'ref', createdAt: '' }
  ]
  return state
}

const work = (state: AppState): AppState['spaces'][number] =>
  state.spaces.find(({ id }) => id === 'work') ?? state.spaces[0]

async function renderTools(state: AppState): Promise<HTMLElement> {
  const { container } = render(createElement(SpaceTools, { state, space: work(state) }))
  await flush()
  return container
}

const lineOf = (container: HTMLElement, name: string): string =>
  [...container.querySelectorAll('span.font-medium')].find(
    (element) => element.textContent === name
  )?.nextElementSibling?.textContent ?? ''

beforeEach(() => {
  useMoly.setState(useMoly.getInitialState(), true)
  stubResizeObserver()
  stubScrollIntoView()
})

it('lists every MCP server with its kind and switches it for the space', async () => {
  const assignMcpServer = vi.fn(async () => defaultState())
  mockMoly({ assignMcpServer, listPlugins: async () => [] })
  const state = toolsState()
  work(state).mcpServerIds = ['fs']
  const container = await renderTools(state)
  expect(get(container, 'h2').textContent).toBe(t('spaceTools.title'))
  expect(lineOf(container, 'docs')).toBe(t('mcp.http'))
  expect(lineOf(container, 'fs')).toBe(t('mcp.stdioDetail'))
  expect(button(container, 'docs').getAttribute('aria-checked')).toBe('false')
  expect(button(container, 'fs').getAttribute('aria-checked')).toBe('true')
  await click(button(container, 'docs'))
  await click(button(container, 'fs'))
  expect(assignMcpServer.mock.calls).toEqual([
    [{ spaceId: 'work' }, 'docs', true],
    [{ spaceId: 'work' }, 'fs', false]
  ])
})

it('points to the MCP servers page while there are none', async () => {
  mockMoly({ listPlugins: async () => [] })
  const state = toolsState()
  state.mcpServers = []
  openSettings('general', 'work')
  const container = await renderTools(state)
  expect(container.textContent).toContain(t('mcp.empty'))
  await click(button(container, t('mcp.manage')))
  expect(useMoly.getState()).toMatchObject({
    settingsView: 'mcp',
    settingsHistory: [{ settingsSpaceId: 'work' }]
  })
})

it("counts the space's plugins as launch does: its own choice over what the set enables", async () => {
  const installed: InstalledPlugin[] = [
    { id: 'base-on', enabledInBase: true },
    { id: 'chosen-on', enabledInBase: false },
    { id: 'chosen-off', enabledInBase: true },
    { id: 'base-off', enabledInBase: false }
  ]
  const listPlugins = vi.fn(async () => installed)
  mockMoly({ listPlugins })
  const state = toolsState()
  work(state).plugins = { enabled: ['chosen-on'], disabled: ['chosen-off'] }
  const container = await renderTools(state)
  expect(listPlugins).toHaveBeenCalledWith('work')
  expect(lineOf(container, t('plugins.title'))).toBe(
    t('spaceTools.pluginsLine', { on: 2, total: 4 })
  )
})

it('says the plugins could not be read instead of showing a count', async () => {
  mockMoly({ listPlugins: vi.fn().mockRejectedValue(new Error('no plugin set')) })
  const container = await renderTools(toolsState())
  const alert = get(container, 'span[role="alert"]')
  expect(alert.textContent).toBe(t('spaceTools.pluginsFailed', { error: 'no plugin set' }))
  expect(container.textContent).not.toContain(t('spaceTools.pluginsNone'))
})

it('shows whether Linear is connected for the space', async () => {
  mockMoly({ listPlugins: async () => [] })
  const state = toolsState()
  const off = await renderTools(state)
  expect(lineOf(off, t('linear.title'))).toBe(t('spaceTools.notConnected'))
  expect(rowButton(off, t('linear.title'), t('spaceTools.setUp'))).toBeDefined()
  work(state).identity.linearAccountId = 'lin'
  const on = await renderTools(state)
  expect(lineOf(on, t('linear.title'))).toBe(t('spaceTools.connected', { account: 'acme' }))
  expect(button(on, t('spaceTools.prompts'))).toBeDefined()
})

it('shows whether Jira is connected for the space and opens its filter page', async () => {
  mockMoly({ listPlugins: async () => [] })
  const state = toolsState()
  const off = await renderTools(state)
  expect(lineOf(off, t('jira.title'))).toBe(t('spaceTools.notConnected'))
  expect(rowButton(off, t('jira.title'), t('spaceTools.setUp'))).toBeDefined()
  state.jiraAccounts = [
    {
      id: 'jira',
      label: 'team.atlassian.net',
      site: 'https://team.atlassian.net',
      email: 'operator@example.test',
      secretRef: 'ref',
      createdAt: ''
    }
  ]
  work(state).identity.jiraAccountId = 'jira'
  const on = await renderTools(state)
  expect(lineOf(on, t('jira.title'))).toBe(
    t('spaceTools.connected', { account: 'team.atlassian.net' })
  )
  await click(button(on, t('jira.filter.title')))
  expect(useMoly.getState()).toMatchObject({ settingsView: 'jira', settingsSpaceId: 'work' })
})

it.each([
  ['plugins', t('spaceTools.manage'), t('plugins.scopeTitle', { name: 'Work' })],
  ['linear', t('spaceTools.setUp'), t('linear.scopeTitle', { name: 'Work' })],
  ['jira', t('spaceTools.setUp'), t('jira.scopeTitle', { name: 'Work' })]
] as const)(
  'opens the space %s page with the space row still marked, and Back returns to the space',
  async (view, label, title) => {
    useMoly.setState({ state: toolsState() })
    mockMoly({
      listPlugins: async () => [],
      checkAccounts: async () => [],
      linearSetup: async () => ({ ready: false }),
      jiraSetup: async () => ({ ready: false }),
      getAbout: async () => null,
      getOptions: async () => []
    })
    openSettings('general', 'work')
    const { container } = render(createElement(App))
    await flush()
    const nav = get(container, `nav[aria-label="${t('settings.sidebar')}"]`)
    const marked = (): string | null =>
      nav.querySelector('[aria-current="page"]')?.textContent ?? null
    expect(marked()).toBe('Work')
    await click(rowButton(container, t(`${view}.title`), label))
    expect(useMoly.getState()).toMatchObject({ settingsView: view, settingsSpaceId: 'work' })
    expect(get(container, 'h1').textContent).toBe(title)
    expect(marked()).toBe('Work')
    await click(button(container, t('settings.back')))
    expect(useMoly.getState()).toMatchObject({ settingsView: 'general', settingsSpaceId: 'work' })
  }
)
