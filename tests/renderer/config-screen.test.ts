// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ConfigOverview } from '../../src/renderer/src/components/ConfigOverview'
import type { ConfigItem, ConfigScope } from '../../src/shared/types'
import { SettingsTitle } from '../../src/renderer/src/components/SettingsTitle'
import { t } from '../../src/renderer/src/strings/t'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import { defaultState } from '../../src/main/store'
import { useMoly } from '../../src/renderer/src/store'
import {
  button,
  click,
  flush,
  mockMoly,
  render,
  stubResizeObserver,
  stubScrollIntoView
} from '../fixtures/dom'

beforeEach(() => {
  stubResizeObserver()
  stubScrollIntoView()
})

const skill: ConfigItem = {
  id: 'alpha',
  vendor: 'claude',
  kind: 'skill',
  scope: { kind: 'base' },
  name: 'alpha',
  description: 'Alpha skill',
  path: '/base/skills/alpha/SKILL.md',
  pluginId: null,
  enabled: null,
  detail: 'Skill body'
}
const pet: ConfigScope = { kind: 'space', spaceId: 'pet' }
const scopes = [
  { scope: skill.scope, label: 'Base' },
  { scope: pet, label: 'Pet' }
]
it('Overview shows agents and commands without skills or write controls', async () => {
  const scope: ConfigScope = { kind: 'account', accountId: 'account' }
  mockMoly({
    listConfigScopes: async () => [...scopes, { scope, label: 'Account' }],
    readConfig: async (selected: ConfigScope) =>
      selected.kind === 'account'
        ? [
            { ...skill, scope },
            {
              ...skill,
              scope,
              id: 'agent',
              kind: 'agent',
              name: 'reviewer',
              detail: 'Review carefully'
            },
            {
              ...skill,
              scope,
              id: 'command',
              kind: 'command',
              name: 'team:check',
              detail: 'Run checks'
            }
          ]
        : []
  })
  const { container } = render(createElement(ConfigOverview))
  await flush()
  await click(button(container, 'Account'))
  expect([...container.querySelectorAll('h2')].map((heading) => heading.textContent)).toEqual([
    'Agents',
    'Commands'
  ])
  expect([...container.querySelectorAll('h3')].map((heading) => heading.textContent)).not.toContain(
    'alpha'
  )
  expect(container.textContent).toContain('reviewer')
  expect(container.textContent).toContain('team:check')
  expect(container.textContent).toContain('Review carefully')
  expect(container.textContent).toContain('Run checks')
  expect(container.querySelector('input, textarea, [contenteditable="true"]')).toBeNull()
  expect(container.querySelector('[role="tabpanel"] button')).toBeNull()
})

function setup(): {
  readConfig: ReturnType<typeof vi.fn<() => Promise<ConfigItem[]>>>
} {
  const readConfig = vi.fn(async (): Promise<ConfigItem[]> => [
    skill,
    { ...skill, id: 'mcp', kind: 'mcp' as const, name: 'server', detail: 'Authorization=***' },
    { ...skill, id: 'plugin', kind: 'plugin' as const, name: 'plugin', enabled: false },
    { ...skill, id: 'inner', name: 'inner skill', pluginId: 'plugin' }
  ])
  mockMoly({
    listConfigScopes: async () => scopes,
    readConfig
  })
  return { readConfig }
}
it('groups read-only config, expands plugin contents, and switches scope and vendor', async () => {
  const { readConfig } = setup()
  const { container } = render(createElement(ConfigOverview))
  await flush()
  expect([...container.querySelectorAll('h3')].map((heading) => heading.textContent)).not.toContain(
    'alpha'
  )
  expect(container.textContent).toContain('Authorization=***')
  expect(container.textContent).not.toContain('fixture-secret')
  expect(container.textContent).toContain('Plugins are not copied in v1.')
  expect(container.querySelectorAll('details')).toHaveLength(1)
  expect(container.querySelector('details')?.textContent).toContain('inner skill')
  expect(container.querySelector('[role="tabpanel"] button')).toBeNull()
  await click(button(container, 'Pet'))
  expect(readConfig).toHaveBeenLastCalledWith(pet, 'claude')
  await click(button(container, 'Codex'))
  expect(readConfig).toHaveBeenLastCalledWith(pet, 'codex')
})
it('shows a read failure with retry and ignores a stale scope response', async () => {
  const { readConfig } = setup()
  readConfig.mockRejectedValueOnce(new Error('Read failed'))
  const { container } = render(createElement(ConfigOverview))
  await flush()
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Read failed')
  await click(button(container, 'Retry'))
  expect([...container.querySelectorAll('h3')].map((heading) => heading.textContent)).not.toContain(
    'alpha'
  )
  let finish: (items: ConfigItem[]) => void = () => {}
  readConfig.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  await click(button(container, 'Pet'))
  await click(button(container, 'Codex'))
  await act(async () => finish([{ ...skill, name: 'stale' }]))
  expect(container.textContent).not.toContain('stale')
})

it('supports keyboard selection of the agent tabs', async () => {
  const { readConfig } = setup()
  const { container } = render(createElement(ConfigOverview))
  await flush()
  const claude = button(container, 'Claude')
  act(() => {
    claude.focus()
    claude.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  })
  await flush()
  expect(document.activeElement).toBe(button(container, 'Codex'))
  expect(button(container, 'Codex').getAttribute('aria-selected')).toBe('true')
  expect(readConfig).toHaveBeenLastCalledWith({ kind: 'base' }, 'codex')
})
it.each([false, true])('opens Skills from the sidebar (collapsed: %s)', async (collapsed) => {
  setup()
  const state = defaultState()
  state.settings.sidebarCollapsed = collapsed
  useMoly.setState({ state, settingsView: null, selectedSessionId: null })
  const { container, unmount } = render(createElement(Sidebar, { state }))
  await click(button(container, 'Skills'))
  expect(useMoly.getState().settingsView).toBe('config')
  unmount()
  useMoly.setState(useMoly.getInitialState(), true)
})

it('omits empty groups and shows one message when there are no rows', async () => {
  const { readConfig } = setup()
  readConfig.mockResolvedValueOnce([])
  const { container } = render(createElement(ConfigOverview))
  await flush()
  expect(container.querySelectorAll('h2')).toHaveLength(0)
  expect(container.querySelector('[role="tabpanel"]')?.textContent).toBe(t('config.empty'))
  await click(button(container, 'Pet'))
  expect([...container.querySelectorAll('h2')].map((heading) => heading.textContent)).toEqual([
    t('config.groups.plugin'),
    t('config.groups.mcp')
  ])
  expect(container.textContent).not.toContain(t('config.empty'))
})

it('shows plugin errors directly without a disclosure or plugin note', async () => {
  const { readConfig } = setup()
  readConfig.mockResolvedValueOnce([
    { ...skill, kind: 'plugin', name: 'Broken plugin', error: 'Invalid plugin manifest' }
  ])
  const { container } = render(createElement(ConfigOverview))
  await flush()
  expect(container.querySelector('details')).toBeNull()
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Invalid plugin manifest')
  expect(container.textContent).toContain('Broken plugin')
  expect(container.textContent).not.toContain(t('config.pluginNote'))
})

it.each(['claudemd', 'agentsmd'] as const)('uses only the group heading for %s', async (kind) => {
  const { readConfig } = setup()
  readConfig.mockResolvedValue([
    { ...skill, kind, name: 'Instruction file', detail: 'Instructions' }
  ])
  const { container } = render(createElement(ConfigOverview))
  await flush()
  if (kind === 'agentsmd') await click(button(container, 'Codex'))
  expect(container.querySelector('h2')?.textContent).toBe(t(`config.groups.${kind}`))
  expect(container.querySelector('h3')).toBeNull()
  expect(container.textContent).toContain('Instructions')
})

it('shows the config title in the settings heading', () => {
  useMoly.setState({ settingsView: 'config', settingsSpaceId: null, settingsProjectId: null })
  const { container, unmount } = render(createElement(SettingsTitle, { state: defaultState() }))
  expect(container.querySelector('h1')?.textContent).toBe(t('config.title'))
  unmount()
  useMoly.setState(useMoly.getInitialState(), true)
})
