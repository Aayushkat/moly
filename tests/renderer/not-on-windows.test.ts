// @vitest-environment jsdom
import { createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { createSpace } from '../../src/main/spaces'
import { defaultState } from '../../src/main/store'
import { AgentsPage } from '../../src/renderer/src/components/settings/AgentsPage'
import { SpaceIsolationSection } from '../../src/renderer/src/components/SpaceIsolationSection'
import { t } from '../../src/renderer/src/strings/t'
import type { Platform } from '../../src/shared/platform'
import { button, click, flush, mockMoly, render } from '../fixtures/dom'

const STRICT_SWITCH = `[role="switch"][aria-label="${t('spaceIsolation.strictToggle')}"]`

async function isolation(
  platform: Platform,
  strictMode: boolean
): Promise<{ container: HTMLElement; setStrictMode: ReturnType<typeof vi.fn> }> {
  const state = defaultState()
  const space = createSpace(state, 'Space')
  space.strictMode = strictMode
  const setStrictMode = vi.fn(async () => ({ state, probe: null }))
  const probeStrictHome = vi.fn(async () => {
    throw new Error('not probed')
  })
  mockMoly({ platform, setStrictMode, probeStrictHome })
  const { container } = render(createElement(SpaceIsolationSection, { state, space }))
  await flush()
  return { container, setStrictMode }
}

it('says strict mode is not on Windows instead of offering its switch', async () => {
  const { container } = await isolation('windows', false)
  expect(container.querySelector(STRICT_SWITCH)).toBeNull()
  expect(container.textContent).toContain(t('spaceIsolation.strictNotOnWindows'))
  expect(container.textContent).not.toContain(t('spaceIsolation.strictTurnOff'))
})

it('lets a strict space brought from a Mac be turned off on Windows, without probing it', async () => {
  const { container, setStrictMode } = await isolation('windows', true)
  expect(container.querySelector('[role="alert"]')).toBeNull()
  await click(button(container, t('spaceIsolation.strictTurnOff')))
  expect(setStrictMode).toHaveBeenCalledWith(expect.any(String), false)
})

it('keeps the strict mode switch on macOS', async () => {
  const { container } = await isolation('mac', false)
  expect(container.querySelector(STRICT_SWITCH)).not.toBeNull()
  expect(container.textContent).not.toContain(t('spaceIsolation.strictNotOnWindows'))
})

it.each([
  ['mac', true],
  ['windows', false]
] as const)('on %s the shared strict-home folders show: %s', (platform, shown) => {
  mockMoly({ platform })
  const { container } = render(createElement(AgentsPage, { settings: defaultState().settings }))
  expect(container.textContent?.includes(t('spaceIsolation.linksTitle'))).toBe(shown)
})
