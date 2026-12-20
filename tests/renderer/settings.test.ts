// @vitest-environment jsdom
import { sessionOf } from '../fixtures/session'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { IdentityEditor } from '../../src/renderer/src/components/IdentityEditor'
import { McpAssignments } from '../../src/renderer/src/components/McpAssignments'
import { GeneralPage } from '../../src/renderer/src/components/settings/GeneralPage'
import { SettingsPanel } from '../../src/renderer/src/components/SettingsPanel'
import { useMoly } from '../../src/renderer/src/store'
import type { AppState, SettingsView } from '../../src/shared/types'
import { plural, t } from '../../src/renderer/src/strings/t'
import { linearServer } from '../fixtures/linear-server'
import { button, click, get, mockMoly, render } from '../fixtures/dom'

// The settings pages read the platform from the preload bridge.
beforeEach(() => mockMoly({}))

vi.mock('../../src/renderer/src/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/renderer/src/store')>()
  return {
    ...actual,
    useMoly: Object.assign(
      <T>(selector: (state: ReturnType<typeof actual.useMoly.getState>) => T): T =>
        selector(actual.useMoly.getState()),
      actual.useMoly
    )
  }
})

function checkedPermission(html: string): string | null | undefined {
  const page = document.createElement('div')
  page.innerHTML = html
  return page
    .querySelector(
      `[role="radiogroup"][aria-label="${t('settings.permissions')}"] [aria-checked="true"]`
    )
    ?.getAttribute('aria-label')
}

it('shows the clipboard screenshot switch in General and saves either choice', async () => {
  const state = defaultState()
  const updateSettings = vi.fn(async () => state)
  mockMoly({ updateSettings })
  const { container, rerender } = render(createElement(GeneralPage, { settings: state.settings }))
  const toggle = button(container, t('settings.offerClipboardScreenshots'))
  expect(toggle.getAttribute('role')).toBe('switch')
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  await click(toggle)
  expect(updateSettings).toHaveBeenLastCalledWith({ offerClipboardScreenshots: false })
  rerender(
    createElement(GeneralPage, {
      settings: { ...state.settings, offerClipboardScreenshots: false }
    })
  )
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  await click(toggle)
  expect(updateSettings).toHaveBeenLastCalledWith({ offerClipboardScreenshots: true })
})

it('shows project fields as inherited space values', () => {
  const state = defaultState()
  const space = state.spaces[0]
  space.identity.commitEmail = 'pet@example.com'
  const html = renderToStaticMarkup(
    createElement(IdentityEditor, {
      state,
      space,
      project: {
        id: 'p',
        spaceId: space.id,
        name: 'Project',
        slug: 'project',
        repoPath: '/repo',
        secrets: [],
        overrides: {}
      }
    })
  )
  expect(html).toContain('Inherit (pet@example.com)')
  expect(html).toContain('Claude accounts')
  expect(html).not.toContain('>None<')
})
it('renders full access and every space editor', () => {
  const state = defaultState()
  const space = { ...state.spaces[0], id: 'second', name: 'Pet' }
  state.spaces.push(space)
  useMoly.setState({ settingsView: 'general', settingsSpaceId: space.id, settingsProjectId: null })
  const html = renderToStaticMarkup(createElement(SettingsPanel, { state }))
  useMoly.setState({ settingsView: null, settingsSpaceId: null, settingsProjectId: null })
  expect(checkedPermission(html)).toBe('Full access')
  expect(html).toContain('Commit email')
  expect(html).toContain('MCP servers')
  expect(html).toContain('Plugins')
})
it('opens project settings without keeping the previous space target', async () => {
  const { openSettings, useMoly } = await import('../../src/renderer/src/store')
  openSettings('general', 'space')
  openSettings('general', null, 'project')
  expect(useMoly.getState()).toMatchObject({ settingsSpaceId: null, settingsProjectId: 'project' })
  openSettings()
  expect(useMoly.getState()).toMatchObject({ settingsSpaceId: null, settingsProjectId: null })
})

it('shows the launched account without commit email in the header', async () => {
  const { SessionAccount } = await import('../../src/renderer/src/components/SessionAccount')
  const identity = {
    ai: { vendor: 'claude' as const, accountId: 'pet', label: 'Pet', email: null },
    github: null,
    commitName: null,
    commitEmail: 'pet@example.com',
    sshKey: null,
    mcp: [],
    plugins: { on: 0, off: 0 },
    acpSessionId: null,
    stale: false
  }
  const html = renderToStaticMarkup(
    createElement(SessionAccount, { identity, session: sessionOf('s'), space: undefined })
  )
  expect(html).toContain('Pet')
  expect(html).not.toContain('pet@example.com')
})

it('gives the only space its own page and keeps it off General', () => {
  const state = defaultState()
  const page = (settingsSpaceId: string | null): string => {
    useMoly.setState({ settingsView: 'general', settingsSpaceId, settingsProjectId: null })
    return renderToStaticMarkup(createElement(SettingsPanel, { state }))
  }
  const space = page(state.spaces[0].id)
  for (const label of ['Commit email', 'MCP servers', 'Plugins']) expect(space).toContain(label)
  expect(checkedPermission(space)).toBe('Full access')
  expect(space).not.toContain(t('settings.appearance'))
  const general = page(null)
  expect(general).toContain(t('settings.appearance'))
  expect(general).toContain(t('settings.keepAwake'))
  for (const gone of ['Commit email', 'Plugins', t('shortcuts.title'), t('selfcheck.run')])
    expect(general).not.toContain(gone)
  useMoly.setState({ settingsView: null, settingsSpaceId: null })
})

it('shows a retryable error when the first state load failed', async () => {
  const { default: App } = await import('../../src/renderer/src/App')
  useMoly.setState({ state: null, appError: 'State could not be read' })
  const html = renderToStaticMarkup(createElement(App))
  expect(html).toContain('role="alert"')
  expect(html).toContain('State could not be read')
  expect(html).toContain('title-bar')
  expect(html).toContain('aria-label="Error"')
  expect(html).toMatch(/<button[^>]*>Retry<\/button>/)
  useMoly.setState({ appError: null })
}, 15_000)

it('shows the switching settings with the persisted defaults on their pages', () => {
  const state = defaultState()
  const page = (settingsView: SettingsView, settingsSpaceId: string | null = null): string => {
    useMoly.setState({ state, settingsView, settingsSpaceId, settingsProjectId: null })
    return renderToStaticMarkup(createElement(SettingsPanel, { state }))
  }
  expect(page('accounts')).toContain('Continue automatically when limits reset')
  expect(page('notifications')).toContain('Limits')
  expect(page('notifications')).toContain('Spawned sessions')
  expect(page('agents')).toContain('Merge policy')
  const space = page('general', state.spaces[0].id)
  expect(space).not.toContain('Merge policy')
  expect(space).not.toContain('Max concurrent agents')
  expect(space).not.toContain('Roles')
  useMoly.setState({ settingsView: null, settingsSpaceId: null })
})

it('shows the Linear entry in space settings and the Linear toolbar title for one space', async () => {
  const { SettingsTitle } = await import('../../src/renderer/src/components/SettingsTitle')
  const state = defaultState()
  useMoly.setState({
    settingsSpaceId: state.spaces[0].id,
    settingsProjectId: null,
    settingsView: 'general'
  })
  const html = renderToStaticMarkup(createElement(SettingsPanel, { state }))
  expect(html).toContain(t('spaceTools.setUp'))
  useMoly.setState({ settingsView: 'linear' })
  expect(renderToStaticMarkup(createElement(SettingsTitle, { state }))).toContain(
    `>${t('linear.scopeTitle', { name: state.spaces[0].name })}</h1>`
  )
  useMoly.setState({ settingsView: null, settingsSpaceId: null })
})

function mcpPage(): { state: AppState; container: HTMLDivElement } {
  const state = defaultState()
  state.spaces.push({ ...state.spaces[0], id: 'second', name: 'Pet', mcpServerIds: ['docs'] })
  state.spaces[0].mcpServerIds = ['docs', 'play']
  state.projects = [
    {
      id: 'p',
      spaceId: state.spaces[0].id,
      name: 'browser-tools',
      slug: 'browser-tools',
      repoPath: '/repo',
      secrets: [],
      overrides: { mcpOverlay: { enabled: [], disabled: ['play'] } }
    }
  ]
  state.mcpServers = [
    {
      id: 'docs',
      name: 'docs',
      transport: 'http',
      url: 'https://docs.example.test/mcp',
      headerSecretRef: 'ref-docs'
    },
    {
      id: 'play',
      name: 'play',
      transport: 'stdio',
      command: 'npx',
      args: ['@playwright/mcp', '--headless'],
      envSecretRefs: { TOKEN: 'ref-token' }
    },
    linearServer('linear', 'ref-1')
  ]
  useMoly.setState({
    settingsView: 'mcp',
    settingsSpaceId: null,
    settingsProjectId: null,
    mcpSecrets: { docs: { header: true, env: {} }, play: { header: null, env: { TOKEN: false } } },
    mcpSecretErrors: {}
  })
  return { state, container: render(createElement(SettingsPanel, { state })).container }
}

function serverRow(container: HTMLElement, name: string): HTMLButtonElement {
  const rows = [...container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')]
  const row = rows.find((element) => element.textContent?.startsWith(name))
  if (!row) throw new Error(`Missing MCP server row ${name}`)
  return row
}

it('shows each MCP server as one row with how it connects, where it points and a short state', () => {
  const { container } = mcpPage()
  const docs = serverRow(container, 'docs')
  const play = serverRow(container, 'play')
  expect(docs.querySelector('.lucide-globe')).not.toBeNull()
  expect(docs.textContent).toContain('https://docs.example.test/mcp')
  expect(docs.textContent).toContain(plural('mcp.spaceCount', 2))
  expect(play.querySelector('.lucide-square-terminal')).not.toBeNull()
  expect(play.textContent).toContain('npx @playwright/mcp --headless')
  expect(play.textContent).toContain(plural('mcp.secretsMissing', 1))
  expect(play.querySelector('.lucide-triangle-alert')).not.toBeNull()
  expect(serverRow(container, 'linear').textContent).toContain(t('mcp.notForAgents'))
  expect(container.querySelector('[role="switch"]')).toBeNull()
})

it('an opened MCP server row shows its connection, secrets, spaces and project exceptions', async () => {
  const assignMcpServer = vi.fn(async () => defaultState())
  const removeMcpServer = vi.fn(async () => {})
  mockMoly({ assignMcpServer, removeMcpServer })
  const { container } = mcpPage()
  const play = serverRow(container, 'play')
  await click(play)
  expect(play.getAttribute('aria-expanded')).toBe('true')
  const body = get(container, `div[id="${play.getAttribute('aria-controls')}"]`)
  expect(body.textContent).toContain(`${t('mcp.connection')}${t('mcp.stdioDetail')}`)
  expect(body.textContent).toContain(`${t('mcp.command')}npx`)
  expect(body.textContent).toContain(`${t('mcp.arguments')}@playwright/mcp --headless`)
  expect(body.textContent).toContain(`TOKEN${t('mcp.secretMissing')}${t('mcp.addSecret')}`)
  expect(body.querySelector('.lucide-triangle-alert')).not.toBeNull()
  expect(body.textContent).toContain(t('mcp.offInProject', { project: 'browser-tools' }))
  const inSpace = (space: string): HTMLButtonElement =>
    button(body, t('mcp.inSpace', { server: 'play', space }))
  expect(inSpace('Default').getAttribute('aria-checked')).toBe('true')
  expect(inSpace('Pet').getAttribute('aria-checked')).toBe('false')
  await click(inSpace('Pet'))
  expect(assignMcpServer).toHaveBeenCalledWith({ spaceId: 'second' }, 'play', true)

  await click(button(body, t('mcp.addSecretLabel', { name: 'TOKEN', server: 'play' })))
  expect(body.querySelector('form')).not.toBeNull()
  await click(button(body, t('common.cancel')))
  expect(body.querySelector('form')).toBeNull()
  await click(button(body, t('mcp.edit', { name: 'play' })))
  expect(body.querySelector('form')).not.toBeNull()
  await click(button(container, t('mcp.add')))
  expect(container.querySelectorAll('form')).toHaveLength(1)
  expect(body.querySelector('form')).toBeNull()
  await click(button(body, t('mcp.remove', { name: 'play' })))
  expect(removeMcpServer).toHaveBeenCalledWith('play')

  const docs = serverRow(container, 'docs')
  await click(docs)
  const docsBody = get(container, `div[id="${docs.getAttribute('aria-controls')}"]`)
  expect(docsBody.textContent).toContain(`${t('mcp.address')}https://docs.example.test/mcp`)
  expect(docsBody.textContent).toContain(`Authorization${t('mcp.inKeychain')}`)
  expect(docsBody.querySelector('.lucide-check')).not.toBeNull()
})

it('collapsing an MCP server row closes its form, as Cancel would', async () => {
  mockMoly({})
  const { container } = mcpPage()
  const docs = serverRow(container, 'docs')
  await click(docs)
  await click(button(container, t('mcp.edit', { name: 'docs' })))
  expect(container.querySelector('form')).not.toBeNull()
  await click(docs)
  await click(docs)
  expect(docs.getAttribute('aria-expanded')).toBe('true')
  expect(container.querySelector('form')).toBeNull()
})

it('an MCP server Linear owns opens without switches or Edit', async () => {
  const { container } = mcpPage()
  const linear = serverRow(container, 'linear')
  await click(linear)
  const body = get(container, `div[id="${linear.getAttribute('aria-controls')}"]`)
  expect(linear.textContent).toContain(t('mcp.notForAgents'))
  expect(body.querySelector('[role="switch"]')).toBeNull()
  expect(body.querySelector('[aria-label="Edit linear"]')).toBeNull()
  expect(button(body, t('mcp.remove', { name: 'linear' }))).toBeDefined()
})

it('a project shows inherited servers and its own changes, and switches them for itself', async () => {
  const assignMcpServer = vi.fn(async () => defaultState())
  mockMoly({ assignMcpServer })
  const state = defaultState()
  const space = state.spaces[0]
  state.mcpServers = [
    { id: 'a', name: 'alpha', transport: 'stdio', command: 'a' },
    { id: 'b', name: 'beta', transport: 'stdio', command: 'b' },
    { id: 'c', name: 'gamma', transport: 'stdio', command: 'c' }
  ]
  space.mcpServerIds = ['a', 'b']
  const project = {
    id: 'p',
    spaceId: space.id,
    name: 'P',
    slug: 'p',
    repoPath: '/repo',
    secrets: [],
    overrides: { mcpOverlay: { enabled: [], disabled: ['b'] } }
  }
  const { container } = render(createElement(McpAssignments, { state, space, project }))
  const rows = [...container.querySelectorAll('[role="switch"]')].map((row) => [
    row.getAttribute('aria-label'),
    row.getAttribute('aria-checked'),
    row.parentElement?.textContent
  ])
  expect(rows).toEqual([
    ['alpha', 'true', 'alpha'],
    ['beta', 'false', `beta${t('mcp.projectChoice')}`],
    ['gamma', 'false', 'gamma']
  ])
  await click(button(container, 'gamma'))
  expect(assignMcpServer).toHaveBeenCalledWith({ projectId: 'p' }, 'c', true)
})

it('shows MCP assignments with a way to the MCP servers page on every project page', () => {
  const state = defaultState()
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
  const html = renderToStaticMarkup(createElement(McpAssignments, { state, space, project }))
  expect(html).toContain(t('mcp.noServers'))
  expect(html).toContain(t('mcp.manage'))
})

it('shows live machine readings and the Auto choice only while Auto is selected', async () => {
  const { apply } = await import('../../src/renderer/src/store')
  const state = defaultState()
  useMoly.setState({
    settingsSpaceId: null,
    settingsProjectId: null,
    settingsView: 'agents',
    machineStatus: null
  })
  const html = (): string => renderToStaticMarkup(createElement(SettingsPanel, { state }))
  expect(html()).not.toContain('This Mac:')
  apply({
    type: 'machine-status',
    status: { cores: 10, memoryGB: 32, busyPct: 80, autoCeiling: 9 }
  })
  expect(useMoly.getState().machineStatus?.busyPct).toBe(80)
  expect(html()).toContain('This Mac: 10 cores, 32 GB · now busy 80%')
  expect(html()).toContain('Auto: 9 tasks · one per core, up to 90% of this machine’s cores')
  apply({
    type: 'machine-status',
    status: { cores: 10, memoryGB: 32, busyPct: 120, autoCeiling: 9 }
  })
  expect(html()).toContain('now busy 120%')
  expect(html()).toContain('Auto: 9 tasks · one per core, up to 90% of this machine’s cores')
  apply({ type: 'machine-status', status: { cores: 1, memoryGB: 4, busyPct: 120, autoCeiling: 1 } })
  expect(html()).toContain('This Mac: 1 core, 4 GB')
  expect(html()).toContain('Auto: 1 task · one per core, up to 90% of this machine’s cores')
  expect(html()).not.toContain('Auto: 1 tasks · one per core, up to 90% of this machine’s cores')
  state.settings.tasksOnThisMac = 3
  expect(html()).toContain('now busy 120%')
  expect(html()).not.toContain('Auto:')
  useMoly.setState({ machineStatus: null })
})
