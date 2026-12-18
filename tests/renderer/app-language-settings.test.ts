// @vitest-environment jsdom
import { act, createElement, memo } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import type { AppState } from '../../src/shared/types'
import App from '../../src/renderer/src/App'
import { SettingsPanel } from '../../src/renderer/src/components/SettingsPanel'
import { apply, loadSystemLocale, useMoly } from '../../src/renderer/src/store'
import { currentLanguage, setLanguage, t } from '../../src/renderer/src/strings/t'
import type { AppLanguageSetting } from '../../src/shared/app-language'
import {
  button,
  click,
  mockMoly,
  render,
  stubResizeObserver,
  stubScrollIntoView
} from '../fixtures/dom'

vi.mock('../../src/renderer/src/components/Board', () => ({
  Board: () => null,
  NewTaskButton: () => null
}))

// Never redraws on its own, so its text only changes when the window remounts.
vi.mock('../../src/renderer/src/components/TitleBar', () => ({
  TitleBar: memo(
    function FrozenTitleBar() {
      return createElement('header', { 'data-frozen': '' }, t('settings.general'))
    },
    () => true
  )
}))

const initial = useMoly.getState()

beforeEach(() => useMoly.setState(initial, true))
afterEach(() => {
  setLanguage('en')
  document.documentElement.lang = ''
})

async function openGeneral(
  systemLocale: string
): Promise<{ container: HTMLElement; updateSettings: ReturnType<typeof vi.fn> }> {
  const updateSettings = vi.fn(async () => defaultState())
  mockMoly({ updateSettings })
  const state = defaultState()
  useMoly.setState({
    state,
    systemLocale,
    settingsView: 'general',
    settingsSpaceId: null,
    settingsProjectId: null
  })
  const { container } = render(createElement(SettingsPanel, { state }))
  await act(async () => {})
  return { container, updateSettings }
}

function stateIn(language: AppLanguageSetting): AppState {
  const state = defaultState()
  state.settings.language = language
  return state
}

it('lists each language by its own name and saves the one picked', async () => {
  const { container, updateSettings } = await openGeneral('es-MX')
  const menu = button(container, 'Language')
  expect(menu.textContent).toBe('System — Español')
  await click(menu)
  const items = [...container.querySelectorAll('[role="menuitemradio"]')].map(
    (item) => item.textContent
  )
  expect(items.slice(1)).toEqual(['English', 'Русский', 'Українська', 'Español', 'Français'])
  await click(button(container, 'Українська'))
  expect(updateSettings).toHaveBeenCalledWith({ language: 'uk' })
})

it('says on the row why System shows English when the Mac speaks a language Moly lacks', async () => {
  const { container } = await openGeneral('de-DE')
  expect(button(container, 'Language').textContent).toBe('System — Deutsch')
  expect(container.textContent).toContain(t('settings.languageSystemMissing'))
  const french = await openGeneral('fr-FR')
  expect(button(french.container, 'Language').textContent).toBe('System — Français')
  expect(french.container.textContent).not.toContain(t('settings.languageSystemMissing'))
})

it('shows Moly in the language the settings choose, System following the Mac', async () => {
  mockMoly({ getSystemLocale: async () => 'fr-CA' })
  apply({ type: 'state', state: stateIn('system') })
  expect(currentLanguage()).toBe('en')
  await loadSystemLocale()
  expect(currentLanguage()).toBe('fr')
  expect(useMoly.getState().language).toBe('fr')
  apply({ type: 'state', state: stateIn('uk') })
  expect(currentLanguage()).toBe('uk')
  expect(t('settings.general')).not.toBe('General')
})

it('redraws the open window in the new language at once', async () => {
  stubResizeObserver()
  stubScrollIntoView()
  mockMoly({
    checkAccounts: async () => {},
    getAbout: async () => null,
    listPlugins: async () => [],
    getOptions: async () => []
  })
  useMoly.setState({ state: stateIn('en'), systemLocale: 'en-US', settingsView: 'general' })
  const { container } = render(createElement(App))
  await act(async () => {})
  expect(button(container, 'Language').textContent).toBe('English')
  await act(async () => apply({ type: 'state', state: stateIn('ru') }))
  expect(button(container, t('settings.language')).textContent).toBe('Русский')
  expect(t('settings.language')).not.toBe('Language')
  expect(container.querySelector('[data-frozen]')?.textContent).toBe(t('settings.general'))
  expect(document.documentElement.lang).toBe('ru')
})

it('names the Mac’s language in its own words, whatever the locale', async () => {
  const { container } = await openGeneral('ja-JP')
  expect(button(container, 'Language').textContent).toBe('System — 日本語')
  const posix = await openGeneral('POSIX')
  expect(button(posix.container, 'Language').textContent).toBe('System — English')
})
