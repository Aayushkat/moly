// @vitest-environment jsdom
import { createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { PluginsEditor } from '../../src/renderer/src/components/PluginsEditor'
import { t } from '../../src/renderer/src/strings/t'
import { render, flush, mockMoly } from '../fixtures/dom'

it('a plugins load failure replaces loading with the error', async () => {
  const failure = t('errors.plugins.configReadFailed', { path: '/plugins.json' })
  const listPlugins = vi.fn().mockRejectedValue(new Error(failure))
  mockMoly({ listPlugins })
  const space = defaultState().spaces[0]
  const view = render(createElement(PluginsEditor, { space }))
  expect(view.container.textContent).toContain(t('plugins.loading'))
  await flush()
  expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(failure)
  expect(view.container.textContent).not.toContain(t('plugins.loading'))
  view.rerender(createElement(PluginsEditor, { space }))
  expect(listPlugins).toHaveBeenCalledTimes(1)
  expect(t('plugins.help')).not.toMatch(/M\d[a-z]?/)
})
