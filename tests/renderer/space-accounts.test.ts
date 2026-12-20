// @vitest-environment jsdom
import { act, createElement, Fragment, type ComponentProps } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import type {
  AccountHealth,
  AppState,
  LimitSnapshot,
  Space,
  SpaceIdentity
} from '../../src/shared/types'
import { SpaceAccounts } from '../../src/renderer/src/components/SpaceAccounts'
import { SpaceCommits } from '../../src/renderer/src/components/SpaceCommits'
import { SpacePage } from '../../src/renderer/src/components/settings/SpacePage'
import { IdentityEditor } from '../../src/renderer/src/components/IdentityEditor'
import { SwitchAccountMenu } from '../../src/renderer/src/components/AccountSwitch'
import { apply, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { button, change, click, get, mockMoly, render, stubScrollIntoView } from '../fixtures/dom'
import { sessionOf } from '../fixtures/session'

const initial = useMoly.getState()
beforeEach(() => useMoly.setState(initial, true))

function snapshot(accountId: string, usedPct: number): LimitSnapshot {
  return {
    accountId,
    fiveHour: { usedPct, resetsAt: '2100-01-01T00:00:00Z' },
    weekly: null,
    fetchedAt: '2026-11-20T00:00:00Z',
    source: 'live-event',
    stale: false
  }
}

function accountsState(): AppState {
  const state = defaultState()
  state.aiAccounts = [
    ['work', 'claude'],
    ['manager', 'claude'],
    ['fresh', 'claude'],
    ['codex main', 'codex']
  ].map(([id, vendor]) => ({
    id,
    vendor: vendor === 'claude' ? 'claude' : 'codex',
    label: id,
    configDir: `/accounts/${id}`,
    email: null,
    createdAt: ''
  }))
  state.spaces[0].identity.claudeAccountIds = ['work', 'manager']
  return state
}

// The app's state as main keeps it: every save lands in the store and comes back from the call.
function liveSpace(state: AppState): {
  current: () => AppState
  update: ReturnType<typeof vi.fn<(id: string, identity: SpaceIdentity) => Promise<AppState>>>
} {
  let current = state
  useMoly.setState({ state, limits: [snapshot('work', 36), snapshot('fresh', 9)] })
  const update = vi.fn(async (id: string, identity: SpaceIdentity) => {
    current = {
      ...current,
      spaces: current.spaces.map((space) => (space.id === id ? { ...space, identity } : space))
    }
    apply({ type: 'state', state: current })
    return current
  })
  mockMoly({ updateSpaceIdentity: update, checkAccounts: vi.fn(async () => []) })
  return { current: () => current, update }
}

function LiveAccounts(): React.JSX.Element | null {
  const state = useMoly((store) => store.state)
  return state && createElement(SpaceAccounts, { state, space: state.spaces[0] })
}

function LiveCommits(): React.JSX.Element | null {
  const state = useMoly((store) => store.state)
  return state && createElement(SpaceCommits, { space: state.spaces[0] })
}

async function leave(input: HTMLInputElement): Promise<void> {
  await act(async () => {
    input.focus()
    input.blur()
  })
}

function alerts(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent ?? '')
}

function chips(container: HTMLElement): string[] {
  return [...container.querySelectorAll('button')]
    .filter((element) => element.getAttribute('aria-label')?.startsWith('Remove '))
    .map((element) => element.parentElement?.textContent ?? '')
}

it('shows each Claude account as a chip with what is left, and a clear text before the first reading', () => {
  liveSpace(accountsState())
  const { container } = render(createElement(LiveAccounts))
  expect(get(container, 'section').querySelector('h2')?.textContent).toBe(t('spaceAccounts.title'))
  expect(chips(container)).toEqual(['work· 64% left', 'manager· not read yet'])
  expect(container.textContent).toContain(t('identity.default'))
})

function switchProps(space: Space): ComponentProps<typeof SwitchAccountMenu> {
  return {
    session: sessionOf('session', { agent: 'claude', accountId: 'work' }),
    space,
    className: 'btn',
    children: 'Switch'
  }
}

it('adds an account from "+ Add" at once and offers it for switching right away', async () => {
  const space = liveSpace(accountsState())
  function View(): React.JSX.Element | null {
    const state = useMoly((store) => store.state)
    if (!state) return null
    return createElement(
      Fragment,
      null,
      createElement(SpaceAccounts, { state, space: state.spaces[0] }),
      createElement(SwitchAccountMenu, switchProps(state.spaces[0]))
    )
  }
  const { container } = render(createElement(View))
  await click(button(container, 'Add a Claude account'))
  const menu = get(container, 'div[role="menu"]')
  expect([...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual([
    'fresh91% left',
    t('spaceAccounts.signIn')
  ])
  await click(button(menu, 'fresh91% left'))
  expect(space.update).toHaveBeenCalledExactlyOnceWith(space.current().spaces[0].id, {
    ...accountsState().spaces[0].identity,
    claudeAccountIds: ['work', 'manager', 'fresh']
  })
  expect(container.querySelector('div[role="menu"]')).toBeNull()
  expect(chips(container)).toContain('fresh· 91% left')
  await click(button(container, 'Switch'))
  expect([...container.querySelectorAll('.menu-item')].map((item) => item.textContent)).toContain(
    'fresh9%'
  )
})

it('removes two accounts clicked quickly, each save built on the one before', async () => {
  const space = liveSpace(accountsState())
  const { container } = render(createElement(LiveAccounts))
  let release = (): void => {}
  const original = space.update.getMockImplementation()
  if (!original) throw new Error('Missing update')
  space.update.mockImplementationOnce(
    (id, identity) => new Promise((resolve) => (release = () => resolve(original(id, identity))))
  )
  await click(button(container, 'Remove work from this space'))
  await click(button(container, 'Remove manager from this space'))
  await act(async () => release())
  expect(space.update.mock.calls.map(([, identity]) => identity.claudeAccountIds)).toEqual([
    ['manager'],
    []
  ])
  expect(space.current().spaces[0].identity.claudeAccountIds).toEqual([])
})

it('opens Accounts and starts signing in a new account of that agent', async () => {
  const startAccountLogin = vi.fn(async () => {})
  liveSpace(accountsState())
  mockMoly({ startAccountLogin, checkAccounts: vi.fn(async () => []) })
  const { container } = render(createElement(LiveAccounts))
  await click(button(container, 'Add a Codex account'))
  await click(button(container, t('spaceAccounts.signIn')))
  expect(startAccountLogin).toHaveBeenCalledExactlyOnceWith('codex', {})
  expect(useMoly.getState()).toMatchObject({
    settingsView: 'accounts',
    accountLoginKind: 'codex'
  })
})

it('saves the Grok, GitHub, Linear, Jira and Higgsfield choice on change, and None clears it', async () => {
  const state = accountsState()
  state.linearAccounts = [
    { id: 'linear', label: 'Work', email: 'operator@example.test', secretRef: 'ref', createdAt: '' }
  ]
  state.jiraAccounts = [
    {
      id: 'jira',
      label: 'team.atlassian.net',
      site: 'https://team.atlassian.net',
      email: 'operator@example.test',
      secretRef: 'ref',
      createdAt: ''
    }
  ]
  state.higgsfieldAccounts = [
    { id: 'higgsfield', label: 'artist@example.test', signedOut: false, createdAt: '' }
  ]
  const space = liveSpace(state)
  const { container } = render(createElement(LiveAccounts))
  const picker = (name: string): HTMLSelectElement => get(container, `select[aria-label="${name}"]`)
  expect(
    [...picker(t('spaceAccounts.linear')).options].map((option) => option.textContent)
  ).toEqual([t('linear.none'), 'Work · operator@example.test'])
  expect([...picker(t('spaceAccounts.jira')).options].map((option) => option.textContent)).toEqual([
    t('jira.none'),
    'team.atlassian.net · operator@example.test'
  ])
  await change(picker(t('spaceAccounts.linear')), 'linear')
  await change(picker(t('spaceAccounts.jira')), 'jira')
  await change(picker(t('spaceAccounts.higgsfield')), 'higgsfield')
  expect(space.current().spaces[0].identity).toMatchObject({
    linearAccountId: 'linear',
    jiraAccountId: 'jira',
    higgsfieldAccountId: 'higgsfield',
    claudeAccountIds: ['work', 'manager']
  })
  expect(picker(t('spaceAccounts.linear')).value).toBe('linear')
  await change(picker(t('spaceAccounts.linear')), '')
  expect(space.current().spaces[0].identity.linearAccountId).toBeNull()
  expect(picker(t('spaceAccounts.grok')).value).toBe('')
  expect(picker(t('spaceAccounts.github')).value).toBe('')
})

it('shows a refused save and keeps the account in the space', async () => {
  const state = accountsState()
  useMoly.setState({ state })
  mockMoly({ updateSpaceIdentity: vi.fn().mockRejectedValue(new Error('Could not save identity')) })
  const { container } = render(createElement(LiveAccounts))
  await click(button(container, 'Remove manager from this space'))
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Could not save identity')
  expect(chips(container)).toHaveLength(2)
})

it('scrolls the accounts into view when a link opens the space at its accounts', () => {
  const scrollIntoView = stubScrollIntoView()
  useMoly.setState({ state: accountsState(), settingsFocus: 'identity' })
  const { container } = render(createElement(LiveAccounts))
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'start' })
  expect(scrollIntoView.mock.contexts[0]).toBe(container.querySelector('section'))
})

it('saves a commit field when it is left, with no identity Save button on the space page', async () => {
  const space = liveSpace(accountsState())
  const { container } = render(createElement(LiveCommits))
  const email = get(container, `input[aria-label="${t('identity.commitEmail')}"]`)
  await change(email, ' pet@example.com ')
  expect(space.update).not.toHaveBeenCalled()
  await leave(email)
  expect(space.current().spaces[0].identity).toMatchObject({
    commitEmail: 'pet@example.com',
    claudeAccountIds: ['work', 'manager']
  })
  await leave(email)
  expect(space.update).toHaveBeenCalledOnce()
  const page = render(
    createElement(SpacePage, { state: space.current(), space: space.current().spaces[0] })
  )
  const titles = [...page.container.querySelectorAll('h2')].map(({ textContent }) => textContent)
  expect(titles.indexOf(t('spaceCommits.title'))).toBe(titles.indexOf(t('spaceAccounts.title')) + 1)
  expect(page.container.textContent).not.toContain(t('identity.save'))
})

it('reads "From your Mac" in an empty commit name or email', () => {
  liveSpace(accountsState())
  const { container } = render(createElement(LiveCommits))
  for (const key of ['commitName', 'commitEmail'] as const) {
    const input = get(container, `input[aria-label="${t(`identity.${key}`)}"]`)
    expect(input.value).toBe('')
    expect(input.placeholder).toBe(t('spaceCommits.fromMac'))
  }
})

it('a commit save made while an account change is still saving keeps that change', async () => {
  const space = liveSpace(accountsState())
  const original = space.update.getMockImplementation()
  if (!original) throw new Error('Missing update')
  let finish = (): void => {}
  space.update.mockImplementationOnce(
    (id, identity) => new Promise((resolve) => (finish = () => resolve(original(id, identity))))
  )
  const { container } = render(
    createElement(Fragment, null, createElement(LiveAccounts), createElement(LiveCommits))
  )
  await click(button(container, 'Remove manager from this space'))
  const name = get(container, `input[aria-label="${t('identity.commitName')}"]`)
  await change(name, 'Pet')
  await leave(name)
  await act(async () => finish())
  expect(space.current().spaces[0].identity).toMatchObject({
    claudeAccountIds: ['work'],
    commitName: 'Pet'
  })
})

it('marks a signed-out or missing account and names one Moly no longer knows', async () => {
  const state = accountsState()
  state.spaces[0].identity.codexAccountIds = ['codex main', 'gone']
  liveSpace(state)
  const health = (id: string, value: AccountHealth['state']): AccountHealth => ({
    id,
    kind: 'claude',
    state: value,
    detail: null,
    checkedAt: ''
  })
  useMoly.setState({
    accountHealth: {
      'codex main': health('codex main', 'signed-out'),
      fresh: health('fresh', 'folder-missing')
    }
  })
  const { container } = render(createElement(LiveAccounts))
  expect(chips(container).slice(2)).toEqual([
    `codex main· ${t('accounts.signedOut')}`,
    `${t('spaceAccounts.unknown')}· ${t('spaceAccounts.notRead')}`
  ])
  await click(button(container, 'Add a Claude account'))
  expect(get(container, 'div[role="menu"]').textContent).toContain(
    `fresh${t('accounts.folderMissing')}`
  )
})

it('moves focus into the Add menu and through it with the arrow keys', async () => {
  liveSpace(accountsState())
  const { container } = render(createElement(LiveAccounts))
  await click(button(container, 'Add a Claude account'))
  const menu = get(container, 'div[role="menu"]')
  const focused = (): string | null | undefined => document.activeElement?.textContent
  expect(focused()).toBe('fresh91% left')
  const press = (key: string): Promise<void> =>
    act(async () => {
      menu.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    })
  await press('ArrowDown')
  expect(focused()).toBe(t('spaceAccounts.signIn'))
  await press('ArrowDown')
  expect(focused()).toBe('fresh91% left')
  await press('ArrowUp')
  expect(focused()).toBe(t('spaceAccounts.signIn'))
})

it('saves the commit name on Enter and keeps a refused email in its field with its own error', async () => {
  const space = liveSpace(accountsState())
  const original = space.update.getMockImplementation()
  if (!original) throw new Error('Missing update')
  space.update.mockImplementation(async (id, identity) => {
    if (identity.commitEmail === 'wrong') throw new Error('Commit email looks wrong')
    return original(id, identity)
  })
  const { container } = render(createElement(LiveCommits))
  const email = get(container, `input[aria-label="${t('identity.commitEmail')}"]`)
  const name = get(container, `input[aria-label="${t('identity.commitName')}"]`)
  await change(email, 'wrong')
  await leave(email)
  expect(alerts(container)).toEqual(['Commit email looks wrong'])
  expect(email.value).toBe('wrong')
  await change(name, 'Pet')
  await act(async () => {
    name.focus()
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  expect(space.current().spaces[0].identity).toMatchObject({ commitName: 'Pet', commitEmail: null })
  expect(alerts(container)).toEqual(['Commit email looks wrong'])
  await change(email, 'pet@example.com')
  await leave(email)
  expect(alerts(container)).toEqual([])
  expect(space.current().spaces[0].identity.commitEmail).toBe('pet@example.com')
})

it('a save queued behind a refused one still saves', async () => {
  const space = liveSpace(accountsState())
  const original = space.update.getMockImplementation()
  if (!original) throw new Error('Missing update')
  let refuse = (): void => {}
  space.update.mockImplementationOnce(
    () => new Promise((_, reject) => (refuse = () => reject(new Error('Could not save identity'))))
  )
  const { container } = render(createElement(LiveAccounts))
  await click(button(container, 'Remove work from this space'))
  await click(button(container, 'Remove manager from this space'))
  await act(async () => refuse())
  expect(alerts(container)).toEqual(['Could not save identity'])
  expect(space.current().spaces[0].identity.claudeAccountIds).toEqual(['work'])
})

it('sets the SSH key from the picker and shows a picker failure', async () => {
  const space = liveSpace(accountsState())
  const pickSshKey = vi
    .fn<() => Promise<string | null>>()
    .mockResolvedValueOnce('/keys/id_ed25519')
    .mockRejectedValueOnce(new Error('Could not open the picker'))
  mockMoly({ updateSpaceIdentity: space.update, pickSshKey })
  const { container } = render(createElement(LiveCommits))
  await click(button(container, t('spaceCommits.choose')))
  expect(space.current().spaces[0].identity.sshKeyPath).toBe('/keys/id_ed25519')
  expect(get(container, `input[aria-label="${t('spaceCommits.sshKey')}"]`).value).toBe(
    '/keys/id_ed25519'
  )
  await click(button(container, t('spaceCommits.choose')))
  expect(alerts(container)).toEqual(['Could not open the picker'])
})

it('keeps Linear and Higgsfield out of a project identity', () => {
  const state = defaultState()
  const project = {
    id: 'p',
    spaceId: state.spaces[0].id,
    name: 'P',
    slug: 'p',
    repoPath: '/p',
    secrets: [],
    overrides: {}
  }
  const { container } = render(
    createElement(IdentityEditor, { state, space: state.spaces[0], project })
  )
  expect(container.querySelector(`select[aria-label="${t('spaceAccounts.linear')}"]`)).toBeNull()
  expect(
    container.querySelector(`select[aria-label="${t('spaceAccounts.higgsfield')}"]`)
  ).toBeNull()
  expect(container.textContent).not.toMatch(/Linear|Higgsfield/)
})

it('shows the same refusal once for each field it came from', async () => {
  const consoleError = vi.spyOn(console, 'error')
  useMoly.setState({ state: accountsState() })
  mockMoly({ updateSpaceIdentity: vi.fn().mockRejectedValue(new Error('Could not save identity')) })
  const { container } = render(createElement(LiveAccounts))
  await click(button(container, 'Remove manager from this space'))
  await change(get(container, `select[aria-label="${t('spaceAccounts.grok')}"]`), '')
  expect(alerts(container)).toEqual(['Could not save identity', 'Could not save identity'])
  expect(consoleError).not.toHaveBeenCalled()
  consoleError.mockRestore()
})
