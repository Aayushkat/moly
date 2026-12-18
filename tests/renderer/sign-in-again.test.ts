// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { SignInAgain } from '../../src/renderer/src/components/SignInAgain'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import type { AccountHealth } from '../../src/shared/types'
import { click, mockMoly, render } from '../fixtures/dom'

const initial = useMoly.getState()
let startAccountLogin: ReturnType<typeof vi.fn>

function health(id: string, state: AccountHealth['state']): AccountHealth {
  return { kind: 'claude', id, state, detail: null, checkedAt: '' }
}

beforeEach(() => {
  useMoly.setState(initial, true)
  startAccountLogin = vi.fn(async () => ({ loginId: 'login' }))
  mockMoly({ startAccountLogin })
  const state = defaultState()
  state.aiAccounts.push({
    id: 'A',
    label: 'Work',
    vendor: 'claude',
    configDir: '/A',
    email: null,
    createdAt: ''
  })
  useMoly.setState({ state, accountHealth: { A: health('A', 'signed-out') } })
})

function signInButton(container: HTMLElement): HTMLButtonElement | null {
  return (
    [...container.querySelectorAll('button')].find(
      (button) => button.textContent === t('accounts.signInAgain')
    ) ?? null
  )
}

it('starts the account’s sign-in on the Accounts page and goes away once it is signed in', async () => {
  const { container } = render(createElement(SignInAgain, { accountId: 'A' }))
  const button = signInButton(container)
  if (!button) throw new Error('Missing Sign in again')
  await click(button)
  expect(startAccountLogin).toHaveBeenCalledWith('claude', { accountId: 'A' })
  expect(useMoly.getState()).toMatchObject({
    settingsView: 'accounts',
    settingsFocus: { accountId: 'A' }
  })
  act(() => useMoly.setState({ accountHealth: { A: health('A', 'ok') } }))
  expect(signInButton(container)).toBeNull()
})

it('opens the default login’s row for a default login without starting a sign-in', async () => {
  useMoly.setState({ accountHealth: { 'default:claude': health('default:claude', 'signed-out') } })
  const { container } = render(createElement(SignInAgain, { accountId: 'default:claude' }))
  const button = signInButton(container)
  if (!button) throw new Error('Missing Sign in again')
  await click(button)
  expect(startAccountLogin).not.toHaveBeenCalled()
  expect(useMoly.getState()).toMatchObject({
    settingsView: 'accounts',
    settingsFocus: { accountId: 'default:claude' }
  })
})

it('offers nothing for an account that was removed', () => {
  useMoly.setState({ accountHealth: { gone: health('gone', 'signed-out') } })
  const { container } = render(createElement(SignInAgain, { accountId: 'gone' }))
  expect(signInButton(container)).toBeNull()
})
