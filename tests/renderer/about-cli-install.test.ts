// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { AboutPage } from '../../src/renderer/src/components/settings/AboutPage'
import { apply, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import type { CliCheck } from '../../src/shared/types'
import { NO_READ_ERRORS } from '../fixtures/cli-check'
import { button, click, mockMoly, render } from '../fixtures/dom'

const check: CliCheck = {
  current: { claude: null, codex: '0.62', grok: '1.0.77' },
  readErrors: NO_READ_ERRORS,
  verified: { claude: null, codex: null },
  state: 'unverified',
  results: []
}

beforeEach(() => useMoly.setState(useMoly.getInitialState(), true))

it('lists Claude Code, Codex and Grok and offers no Install on macOS', () => {
  mockMoly({ platform: 'mac' })
  act(() => apply({ type: 'cli-check', check }))
  const { container } = render(createElement(AboutPage))
  for (const agent of ['claude', 'codex', 'grok'] as const) {
    expect(container.textContent).toContain(t(`accountsPage.vendor.${agent}`))
  }
  expect(container.textContent).toContain('0.62')
  expect(container.textContent).toContain('1.0.77')
  expect(container.textContent).toContain(t('settings.cliMissing'))
  expect(() => button(container, t('cliInstall.install'))).toThrow()
})

it('installs a missing CLI on Windows: Installing…, then its version', async () => {
  const installCli = vi.fn(async () => {})
  mockMoly({ platform: 'windows', installCli })
  act(() => apply({ type: 'cli-check', check }))
  const { container } = render(createElement(AboutPage))
  await click(button(container, t('cliInstall.install')))
  expect(installCli).toHaveBeenCalledWith('claude')
  act(() => apply({ type: 'cli-install', agent: 'claude', state: 'installing' }))
  expect(container.querySelector('[role=status]')?.textContent).toBe(t('cliInstall.installing'))
  act(() => {
    apply({
      type: 'cli-check',
      check: { ...check, current: { ...check.current, claude: '2.1.4' } }
    })
    apply({
      type: 'cli-install',
      agent: 'claude',
      state: 'installed',
      version: '2.1.4',
      output: '',
      folders: []
    })
  })
  expect(container.textContent).toContain('2.1.4')
  expect(container.textContent).not.toContain(t('settings.cliMissing'))
})

it('shows a failed install with Retry and its output and searched folders in Details', async () => {
  const installCli = vi.fn(async () => {})
  mockMoly({ platform: 'windows', installCli })
  act(() => apply({ type: 'cli-check', check }))
  const { container } = render(createElement(AboutPage))
  act(() =>
    apply({
      type: 'cli-install',
      agent: 'claude',
      state: 'failed',
      reason: 'Access denied',
      output: 'Downloading…\nAccess denied',
      folders: ['C:\\Users\\a\\.local\\bin']
    })
  )
  expect(container.querySelector('[role=alert]')?.textContent).toBe(
    t('cliInstall.failed', { reason: 'Access denied' })
  )
  const details = container.querySelector('details')
  expect(details?.open).toBe(false)
  expect(details?.querySelector('pre')?.textContent).toBe('Downloading…\nAccess denied')
  expect(details?.textContent).toContain('C:\\Users\\a\\.local\\bin')
  await click(button(container, t('cliInstall.retry')))
  expect(installCli).toHaveBeenCalledWith('claude')
})
