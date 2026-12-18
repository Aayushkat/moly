// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { addProject, createSpace } from '../../src/main/spaces'
import App from '../../src/renderer/src/App'
import { SettingsTitle } from '../../src/renderer/src/components/SettingsTitle'
import { apply, backSettings, openSettings, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import {
  button,
  click,
  get,
  mockMoly,
  render,
  stubResizeObserver,
  stubScrollIntoView
} from '../fixtures/dom'

vi.mock('../../src/renderer/src/components/Board', () => ({
  Board: () => null,
  NewTaskButton: () => null
}))

function settingsState(): ReturnType<typeof defaultState> {
  const state = defaultState()
  const space = createSpace(state, 'Work', { icon: 'paw', color: 8 })
  space.id = 'work-space'
  const project = addProject(state, '/repo', space.id)
  project.id = 'project'
  return state
}

beforeEach(() => {
  useMoly.setState(useMoly.getInitialState(), true)
  useMoly.setState({ state: settingsState() })
  stubResizeObserver()
  stubScrollIntoView()
  mockMoly({
    checkAccounts: async () => {},
    getAbout: async () => null,
    listPlugins: async () => [],
    getOptions: async () => []
  })
})

function title(): ReturnType<typeof render> {
  return render(createElement(SettingsTitle, { state: settingsState() }))
}

function backArrow(container: ParentNode): Element | null {
  return container.querySelector(`button[aria-label="${t('settings.back')}"]`)
}

function key(key: string, metaKey = false, target: EventTarget = window): void {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key, metaKey, cancelable: true, bubbles: true })
    )
  })
}

it('shows a back arrow after navigating inside Settings and returns to the previous screen', async () => {
  openSettings()
  const { container } = title()
  expect(backArrow(container)).toBeNull()
  act(() => openSettings('general', 'work-space', null, null, 'push'))
  await click(button(container, t('settings.back')))
  expect(useMoly.getState()).toMatchObject({
    settingsView: 'general',
    settingsSpaceId: null,
    settingsProjectId: null,
    settingsHistory: []
  })
  expect(backArrow(container)).toBeNull()
})

it('remembers General → Space → Project and ignores repeated destinations', async () => {
  openSettings()
  openSettings('general', 'work-space', null, 'identity', 'push')
  openSettings('general', null, 'project', null, 'push')
  openSettings('general', null, 'project', null, 'push')
  const { container } = title()
  await click(button(container, t('settings.back')))
  expect(useMoly.getState()).toMatchObject({
    settingsSpaceId: 'work-space',
    settingsProjectId: null,
    settingsFocus: 'identity'
  })
  await click(button(container, t('settings.back')))
  expect(useMoly.getState()).toMatchObject({
    settingsView: 'general',
    settingsSpaceId: null,
    settingsHistory: []
  })
})

it('leaves the entry screen unchanged when Back has no history', () => {
  openSettings()
  backSettings()
  expect(useMoly.getState()).toMatchObject({ settingsView: 'general', settingsHistory: [] })
})

it('⌘[ goes back and Escape closes nested Settings through the App handler', () => {
  openSettings()
  openSettings('general', 'work-space', null, null, 'push')
  openSettings('general', null, 'project', null, 'push')
  render(createElement(App))
  key('[', true)
  expect(useMoly.getState()).toMatchObject({
    settingsView: 'general',
    settingsSpaceId: 'work-space'
  })
  key('Escape')
  expect(useMoly.getState()).toMatchObject({ settingsView: null, settingsHistory: [] })
})

it('leaves dialog keys alone', () => {
  openSettings()
  openSettings('general', 'work-space', null, null, 'push')
  const { container } = render(createElement(App))
  const dialog = document.createElement('dialog')
  dialog.open = true
  container.append(dialog)
  key('[', true, dialog)
  key('Escape', false, dialog)
  expect(useMoly.getState().settingsSpaceId).toBe('work-space')
})

it('Escape with an open menu in Settings closes only the menu', async () => {
  openSettings('agents')
  const { container } = render(createElement(App))
  await click(button(container, t('settings.tasksOnThisMac')))
  expect(container.querySelector('[role="menu"]')).not.toBeNull()
  key('Escape', false, document.body)
  expect(container.querySelector('[role="menu"]')).toBeNull()
  expect(useMoly.getState().settingsView).toBe('agents')
})

it('⌘[ goes back from a focused Settings text field', () => {
  openSettings()
  openSettings('general', 'work-space', null, null, 'push')
  const { container } = render(createElement(App))
  const input = get(container, 'input')
  act(() => input.focus())
  key('[', true, input)
  expect(useMoly.getState()).toMatchObject({ settingsView: 'general', settingsSpaceId: null })
  expect(useMoly.getState().settingsHistory).toHaveLength(0)
})

it('Escape first blurs a Settings text field, then closes Settings', () => {
  openSettings()
  openSettings('general', 'work-space', null, null, 'push')
  const { container } = render(createElement(App))
  const input = get(container, 'input')
  act(() => input.focus())
  key('Escape', false, input)
  expect(document.activeElement).not.toBe(input)
  expect(useMoly.getState().settingsSpaceId).toBe('work-space')
  expect(useMoly.getState().settingsView).toBe('general')
  key('Escape', false, document.activeElement ?? window)
  expect(useMoly.getState().settingsView).toBeNull()
})

it('opening Settings from the sidebar or menu accelerator resets history to General', async () => {
  openSettings()
  openSettings('general', 'work-space', null, null, 'push')
  const { container } = render(createElement(App))
  expect(backArrow(title().container)).not.toBeNull()
  await click(button(container, 'Work'))
  expect(useMoly.getState()).toMatchObject({ settingsSpaceId: 'work-space', settingsHistory: [] })
  openSettings('general', null, 'project', null, 'push')
  await click(button(container, t('settings.title')))
  expect(useMoly.getState()).toMatchObject({ settingsView: 'general', settingsSpaceId: null })
  expect(backArrow(container)).toBeNull()
  act(() => {
    openSettings('general', 'work-space', null, null, 'push')
    apply({ type: 'open-settings', view: 'general' })
  })
  expect(useMoly.getState()).toMatchObject({ settingsView: 'general', settingsSpaceId: null })
  expect(backArrow(container)).toBeNull()
})

it('Back skips deleted-space entries that resolve to the current General screen', () => {
  openSettings('changelog')
  openSettings('general', 'work-space', null, null, 'push')
  openSettings('general', null, null, null, 'push')
  const state = settingsState()
  state.spaces = state.spaces.filter(({ id }) => id !== 'work-space')
  useMoly.setState({ state })
  backSettings()
  expect(useMoly.getState()).toMatchObject({ settingsView: 'changelog', settingsHistory: [] })
})

it('opens Shortcuts from the Settings sidebar as a page of its own', async () => {
  openSettings()
  const { container } = render(createElement(App))
  await click(button(container, t('shortcuts.title')))
  expect(useMoly.getState()).toMatchObject({ settingsView: 'shortcuts', settingsHistory: [] })
  expect(container.querySelectorAll('main [aria-pressed]')).toHaveLength(
    settingsState().spaces.length + 10
  )
  expect(button(container, t('shortcuts.reset'))).toBeDefined()
})

it('Back from a space’s settings leaves no space section behind', async () => {
  openSettings()
  const { container } = render(createElement(App))
  expect(container.querySelector(`input[aria-label="${t('space.name')}"]`)).toBeNull()
  act(() => openSettings('general', 'work-space', null, null, 'push'))
  expect(container.querySelector(`input[aria-label="${t('space.name')}"]`)).not.toBeNull()
  await click(button(get(container, 'header'), t('settings.back')))
  expect(container.querySelector(`input[aria-label="${t('space.name')}"]`)).toBeNull()
  expect(container.textContent).toContain(t('settings.appearance'))
})

it('shows the stored appearance and requests a new palette from General', async () => {
  const state = settingsState()
  state.settings.appearance = 'aurora'
  useMoly.setState({ state })
  const updateSettings = vi.fn(async () => state)
  mockMoly({ updateSettings })
  openSettings()
  const { container } = render(createElement(App))
  expect(get(container, 'input[value="aurora"]').checked).toBe(true)
  await click(get(container, 'input[value="mono"]'))
  expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ appearance: 'mono' })
})
