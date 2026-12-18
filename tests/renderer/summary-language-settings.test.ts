// @vitest-environment jsdom
import { act, createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { SettingsPanel } from '../../src/renderer/src/components/SettingsPanel'
import { useMoly } from '../../src/renderer/src/store'
import { summaryLanguageChoices } from '../../src/renderer/src/summary-language-view'
import { button, click, mockMoly, render } from '../fixtures/dom'

it('starts on Same as Moly, naming the language Moly shows, and saves another language when picked', async () => {
  const updateSettings = vi.fn(async () => defaultState())
  mockMoly({ updateSettings })
  const state = defaultState()
  useMoly.setState({
    state,
    systemLocale: 'de-DE',
    language: 'en',
    settingsView: 'general',
    settingsSpaceId: null,
    settingsProjectId: null
  })
  const { container } = render(createElement(SettingsPanel, { state }))
  await act(async () => {})
  const menu = button(container, 'Language for summaries and the orchestrator')
  expect(menu.textContent).toBe('Same as Moly — English')
  await click(menu)
  await click(button(container, 'German'))
  expect(updateSettings).toHaveBeenCalledWith({ summaryLanguage: 'de' })
})

it('offers Same as Moly on top, then each language once by English name', () => {
  const choices = summaryLanguageChoices('ru')
  expect(choices[0]).toMatchObject({ value: null, label: 'Same as Moly — Russian' })
  const labels = choices.slice(1).map(({ label }) => label)
  expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, 'en')))
  expect(new Set(labels).size).toBe(labels.length)
})
