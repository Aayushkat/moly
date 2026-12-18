// @vitest-environment jsdom
import { act, createElement } from 'react'
import { expect, it, vi } from 'vitest'
import type { MolyEvent } from '../../src/shared/types'
import { InstalledVersion } from '../../src/renderer/src/components/InstalledVersion'
import { t } from '../../src/renderer/src/strings/t'
import { button, click, mockMoly, render } from '../fixtures/dom'

it('shows one quiet installed-version line, invokes soft restart and removes its listener', async () => {
  const handlers = new Set<(event: MolyEvent) => void>()
  const restart = vi.fn(async () => {})
  mockMoly({
    installedVersion: async () => true,
    softRestart: restart,
    onEvent: (handler: (event: MolyEvent) => void) => {
      handlers.add(handler)
      return () => {
        handlers.delete(handler)
      }
    }
  })
  const { container, unmount } = render(createElement(InstalledVersion))
  await act(async () => {})
  expect(container.textContent).toContain(t('quit.installed'))
  await click(button(container, t('quit.restart')))
  expect(restart).toHaveBeenCalledOnce()
  act(() => {
    for (const handler of handlers) handler({ type: 'installed-build', available: true })
  })
  expect(container.querySelectorAll('aside')).toHaveLength(1)
  act(() => {
    for (const handler of handlers) handler({ type: 'restart-state', running: 'restart' })
  })
  const restarting = button(container, t('restart.restarting'))
  expect(restarting.disabled).toBe(true)
  act(() => {
    for (const handler of handlers) handler({ type: 'restart-state', running: 'quit' })
  })
  expect(button(container, t('restart.quitting')).disabled).toBe(true)
  act(() => {
    for (const handler of handlers) handler({ type: 'restart-state', running: null })
  })
  expect(button(container, t('quit.restart')).disabled).toBe(false)
  act(() => {
    for (const handler of handlers) handler({ type: 'installed-build', available: false })
  })
  expect(container.textContent).toBe('')
  unmount()
  expect(handlers.size).toBe(0)
})

it('shows the update ready badge with its task count and restarts on Restart now', async () => {
  const handlers = new Set<(event: MolyEvent) => void>()
  const restart = vi.fn(async () => {})
  mockMoly({
    readyUpdateTasks: async () => 3,
    softRestart: restart,
    onEvent: (handler: (event: MolyEvent) => void) => {
      handlers.add(handler)
      return () => handlers.delete(handler)
    }
  })
  const { container } = render(createElement(InstalledVersion))
  await act(async () => {})
  expect(container.textContent).toContain('Update ready · 3 tasks')
  expect(container.textContent).not.toContain(t('quit.installed'))
  await click(button(container, t('quit.restartNow')))
  expect(restart).toHaveBeenCalledOnce()
  act(() => {
    for (const handler of handlers) handler({ type: 'update-ready', tasks: 1 })
  })
  expect(container.textContent).toContain('Update ready · 1 task')
  act(() => {
    for (const handler of handlers) handler({ type: 'update-ready', tasks: null })
  })
  expect(container.textContent).toBe('')
})
