// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { AppState, SettingsView } from '../../src/shared/types'
import { defaultState } from '../../src/main/store'
import { SettingsPanel } from '../../src/renderer/src/components/SettingsPanel'
import { useMoly } from '../../src/renderer/src/store'
import { button, change, click, get, mockMoly, render } from '../fixtures/dom'

vi.mock('../../src/renderer/src/components/AccountsPanel', () => ({ AccountsPanel: () => null }))
const updateSettings = vi.fn(async () => defaultState())
beforeEach(() => {
  updateSettings.mockClear()
  mockMoly({
    updateSettings
  })
})
function setup(
  settingsView: SettingsView = 'accounts'
): ReturnType<typeof render> & { state: AppState; input: HTMLInputElement } {
  const state = defaultState()
  useMoly.setState({ state, settingsView, settingsSpaceId: null, settingsProjectId: null })
  const view = render(createElement(SettingsPanel, { state }))
  return { ...view, state, input: get(view.container, 'input[type="number"]') }
}
it('sends only edited fields while state delivery is delayed', async () => {
  const { container, input } = setup()
  await change(input, '15')
  await click(button(container, 'Switch accounts automatically (same vendor)'))
  expect(updateSettings.mock.calls).toEqual([
    [{ switching: { thresholdPct: 15 } }],
    [{ switching: { autoSwitchSameVendor: false } }]
  ])
})
it.each(['150', '', '-1'])(
  'explains invalid threshold %s and restores the stored value on blur',
  async (value) => {
    const { container, input } = setup()
    await change(input, value)
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('0–100')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(updateSettings).not.toHaveBeenCalled()
    await act(async () => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    expect(input.value).toBe('2')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  }
)

it('changes the idle stop time and rejects nonpositive or fractional minutes', async () => {
  const { container } = setup('agents')
  const input = get<'input'>(container, 'input[aria-label="Stop an idle agent after"]')
  expect(input.value).toBe('15')
  expect(input.classList.contains('w-14')).toBe(true)
  expect(input.classList.contains('text-right')).toBe(true)
  expect(input.nextElementSibling?.textContent).toBe('min')
  await change(input, '30')
  expect(updateSettings).toHaveBeenLastCalledWith({ idleReaperMinutes: 30 })
  updateSettings.mockClear()
  for (const value of ['', '0', '-1', '1.5', '9007199254740992']) {
    await change(input, value)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('whole number')
  }
  expect(updateSettings).not.toHaveBeenCalled()
})
