// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { SessionHeader } from '../../src/renderer/src/components/SessionHeader'
import { TitleBar } from '../../src/renderer/src/components/TitleBar'
import { resetTime } from '../../src/renderer/src/format'
import { apply, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import type {
  AppState,
  LimitSnapshot,
  Project,
  Session,
  SessionIdentityView
} from '../../src/shared/types'
import { button, click, mockMoly, render } from '../fixtures/dom'
import { IDENTITY } from '../fixtures/identity'
import { sessionOf, taskOf } from '../fixtures/session'

const EMAIL = IDENTITY.accountEmail
const initial = useMoly.getState()
const fiveReset = '2099-01-01T17:00:00Z'
const weekReset = '2099-01-05T17:00:00Z'
const api = {
  switchAccount: vi.fn(async () => ({ mode: 'load' as const, sessionId: 's' })),
  answerSpaceSwitchOffer: vi.fn(async () => {}),
  updateSettings: vi.fn(async () => defaultState()),
  transferToVendor: vi.fn(async () => ({ session: sessionOf('next') }))
}
const offer = {
  id: 'offer',
  spaceId: 'space',
  fromAccountId: 'a',
  toAccountId: 'b',
  sessionIds: ['peer1', 'peer2', 'peer3']
}

function identityOf(accountId: string, label: string, email: string | null): SessionIdentityView {
  return {
    ai: { vendor: 'claude', accountId, label, email },
    acpSessionId: null,
    stale: false
  }
}

function limit(accountId: string, five: number, week: number): LimitSnapshot {
  return {
    accountId,
    source: 'live-event',
    stale: false,
    fetchedAt: '',
    fiveHour: { usedPct: five, resetsAt: fiveReset },
    weekly: { usedPct: week, resetsAt: weekReset }
  }
}

function setup(patch: Partial<Session> = {}): {
  state: AppState
  project: Project
  session: Session
} {
  const state = defaultState()
  const project = {
    id: 'project',
    spaceId: state.spaces[0].id,
    name: 'Repo',
    slug: 'repo',
    repoPath: '/repo',
    secrets: [],
    overrides: {}
  }
  const session = sessionOf('s', { accountId: 'a', context: { used: 40, size: 100 }, ...patch })
  state.projects = [project]
  state.tasks = [taskOf('s')]
  state.sessions = [session]
  state.spaces[0].identity.claudeAccountIds = ['a', 'b', 'c']
  state.aiAccounts = [
    ['a', 'Claude 2', EMAIL],
    ['b', 'Claude 1', 'one@x.test'],
    ['c', 'Claude 3', 'three@x.test']
  ].map(([id, label, email]) => ({
    id,
    vendor: 'claude',
    label,
    email,
    configDir: `/accounts/${id}`,
    createdAt: ''
  }))
  useMoly.setState({
    state,
    identities: { s: identityOf('a', 'Claude 2', EMAIL) },
    limits: [limit('a', 64, 41), limit('b', 12, 30), limit('c', 100, 70)]
  })
  return { state, project, session }
}

function pill(container: ParentNode): HTMLButtonElement {
  return button(container, `Claude 2 ${EMAIL}`)
}

beforeEach(() => {
  vi.clearAllMocks()
  useMoly.setState(initial, true)
  mockMoly(api)
})
afterEach(() => {
  vi.useRealTimers()
})

it('the session name, task, account, context, preview and compact share the title bar row', () => {
  const { state, session } = setup()
  useMoly.setState({ selectedSessionId: session.id })
  const { container } = render(createElement(TitleBar, { state }))
  const row = container.querySelector('.title-content')
  if (!row) throw new Error('Missing title row')
  expect(row.querySelector('h1 .agent-logo')).not.toBeNull()
  expect(row.textContent).toContain(state.tasks[0].title)
  expect(pill(row)).toBeTruthy()
  expect(row.textContent).toContain(t('header.context'))
  expect(button(row, t('preview.title'))).toBeTruthy()
  expect(button(row, t('header.compact'))).toBeTruthy()
  expect(container.querySelectorAll('.title-content')).toHaveLength(1)
})

it('Restart sits in the same row when the session needs it', () => {
  const { state, session } = setup()
  useMoly.setState({
    selectedSessionId: session.id,
    identities: { s: { ...identityOf('a', 'Claude 2', null), stale: true } }
  })
  const { container } = render(createElement(TitleBar, { state }))
  expect(
    container.querySelector('.title-content')?.contains(button(container, t('header.restart')))
  ).toBe(true)
})

it('the pill shows the logo, the short name, the 5-hour bar and a chevron', () => {
  const props = setup()
  const { container } = render(createElement(SessionHeader, props))
  const trigger = pill(container)
  expect(trigger.querySelector('.agent-logo')).not.toBeNull()
  expect(trigger.textContent).toBe('Claude 2')
  expect(trigger.querySelector('[role=meter]')?.getAttribute('aria-valuenow')).toBe('64')
  expect(trigger.querySelector('svg.lucide-chevron-down')).not.toBeNull()
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})

it('a Codex session pill follows the weekly window', () => {
  const props = setup({ agent: 'codex', accountId: null })
  useMoly.setState({
    state: { ...props.state, aiAccounts: [] },
    identities: {},
    limits: [{ ...limit('default:codex', 90, 41), accountId: 'default:codex' }]
  })
  const { container } = render(createElement(SessionHeader, props))
  const meter = container.querySelector('[role=meter]')
  expect(meter?.getAttribute('aria-valuenow')).toBe('41')
  expect(meter?.getAttribute('aria-label')).toBe(t('limits.window.weekly'))
})

it('without an account name the pill shows the email before the at sign', () => {
  const props = setup()
  useMoly.setState({
    state: { ...props.state, aiAccounts: [] },
    identities: { s: identityOf('a', '', EMAIL) }
  })
  const { container } = render(createElement(SessionHeader, props))
  expect(button(container, EMAIL).textContent).toBe('claude.one')
})

it('the menu starts with the current account and both limits', async () => {
  const props = setup()
  const { container } = render(createElement(SessionHeader, props))
  await click(pill(container))
  const menu = container.querySelector('[role=dialog]')
  expect(menu?.firstElementChild?.textContent).toContain('Claude 2')
  expect(menu?.firstElementChild?.textContent).toContain(EMAIL)
  expect(menu?.querySelectorAll('.detail-row')).toHaveLength(2)
  for (const text of [
    '5-hour',
    'weekly',
    '64% used',
    '41% used',
    resetTime(fiveReset),
    resetTime(weekReset)
  ])
    expect(menu?.textContent).toContain(text)
})

it('other accounts of the agent show a ring and percent; one at its limit cannot be picked', async () => {
  const props = setup()
  const { container } = render(createElement(SessionHeader, props))
  await click(pill(container))
  const menu = container.querySelector('[role=dialog]')
  expect(menu?.textContent).toContain(t('limits.switchTo'))
  const one = button(container, 'Claude 1one@x.test30%')
  const three = button(
    container,
    `Claude 3${t('limits.reachedReset', { time: resetTime(fiveReset) })}100%`
  )
  expect(one.querySelector('.usage-ring')).not.toBeNull()
  expect(one.querySelector('.usage-value')?.getAttribute('stroke-dasharray')).toBe('12 100')
  expect(one.disabled).toBe(false)
  expect(three.disabled).toBe(true)
  expect(
    [...(menu?.querySelectorAll('button') ?? [])].some((item) =>
      item.textContent?.startsWith('Claude 2')
    )
  ).toBe(false)
  await click(three)
  expect(api.switchAccount).not.toHaveBeenCalled()
})

it('picking an account switches the session and confirms it briefly', async () => {
  vi.useFakeTimers()
  const props = setup()
  const { container } = render(createElement(SessionHeader, props))
  await click(pill(container))
  await click(button(container, 'Claude 1one@x.test30%'))
  expect(api.switchAccount).toHaveBeenCalledWith('s', 'b', false)
  expect(container.querySelector('[role=dialog]')).toBeNull()
  expect(container.querySelector('[role=status]')?.textContent).toBe('Now on Claude 1.')
  act(() => vi.advanceTimersByTime(2000))
  expect(container.querySelector('[role=status]')).toBeNull()
})

it('the confirmation does not cover the question about the other sessions', async () => {
  const props = setup({ accountId: 'a' })
  const { container } = render(createElement(SessionHeader, props))
  api.switchAccount.mockImplementationOnce(async () => {
    apply({
      type: 'space-switch-offer',
      sessionId: 's',
      offer: { ...offer, fromAccountId: 'b', toAccountId: 'a' }
    })
    return { mode: 'load', sessionId: 's' }
  })
  await click(pill(container))
  await click(button(container, 'Claude 1one@x.test30%'))
  expect(container.querySelector('[role=dialog]')?.textContent).toContain('3 other sessions')
  expect(container.querySelector('[role=status]')).toBeNull()
})

it('a working session is asked first; Switch stops it and moves to the account', async () => {
  const props = setup({ status: 'running' })
  const { container } = render(createElement(SessionHeader, props))
  await click(pill(container))
  await click(button(container, 'Claude 1one@x.test30%'))
  const question = container.querySelector('dialog')
  if (!question) throw new Error('Missing question')
  expect(question.textContent).toContain('Stop the current work and continue on Claude 1?')
  expect(api.switchAccount).not.toHaveBeenCalled()
  expect(container.querySelector('[role=dialog]')).toBeNull()
  await click(button(question, 'Cancel'))
  expect(container.querySelector('dialog')).toBeNull()
  expect(container.querySelector('[role=dialog]')).toBeNull()
  await click(pill(container))
  await click(button(container, 'Claude 1one@x.test30%'))
  const again = container.querySelector('dialog')
  if (!again) throw new Error('Missing question')
  await click(button(again, 'Switch'))
  expect(api.switchAccount).toHaveBeenCalledWith('s', 'b', true)
  expect(container.querySelector('dialog')).toBeNull()
})

function openOffer(): ReturnType<typeof render> {
  const props = setup({ accountId: 'b' })
  const view = render(createElement(SessionHeader, props))
  act(() => apply({ type: 'space-switch-offer', sessionId: 's', offer }))
  return view
}

it('other sessions on the old account are asked about inside the same menu', () => {
  const view = openOffer()
  const menu = view.container.querySelector('[role=dialog]')
  expect(menu?.textContent).toContain('3 other sessions in this space are on Claude 2.')
  expect(menu?.querySelector('.detail-row')).toBeNull()
  expect(button(view.container, t('switching.switchThemToo'))).toBeTruthy()
  expect(button(view.container, t('switching.onlyThisOne'))).toBeTruthy()
})

it.each([
  ['Switch them too', true],
  ['Only this one', false]
] as const)('5: %s sends the decision and closes the menu', async (label, move) => {
  const view = openOffer()
  api.answerSpaceSwitchOffer.mockImplementationOnce(async () => {
    apply({ type: 'space-switch-offer', sessionId: 's', offer: null })
  })
  await click(button(view.container, label))
  expect(api.answerSpaceSwitchOffer).toHaveBeenCalledWith('s', 'offer', move)
  expect(view.container.querySelector('[role=dialog]')).toBeNull()
})

it('a failed bulk switch is reported and the question stays', async () => {
  const view = openOffer()
  api.answerSpaceSwitchOffer.mockRejectedValueOnce(new Error('Could not switch all sessions'))
  await click(button(view.container, t('switching.switchThemToo')))
  expect(useMoly.getState().actionErrors.s).toBe('Could not switch all sessions')
  expect(button(view.container, t('switching.onlyThisOne')).disabled).toBe(false)
})

it('an offer main withdraws leaves the account list', () => {
  const view = openOffer()
  act(() => apply({ type: 'space-switch-offer', sessionId: 's', offer: null }))
  expect(view.container.textContent).not.toContain('other sessions in this space')
  expect(view.container.textContent).toContain(t('limits.switchTo'))
})

it('the menu holds the automatic switch toggle and hand-off to another agent', async () => {
  const props = setup()
  const { container } = render(createElement(SessionHeader, props))
  await click(pill(container))
  const toggle = button(container, t('switching.automatic'))
  expect(toggle.getAttribute('role')).toBe('switch')
  await click(toggle)
  expect(api.updateSettings).toHaveBeenCalledWith({
    switching: { autoSwitchSameVendor: !props.state.settings.switching.autoSwitchSameVendor }
  })
  await click(button(container, 'Hand off to Codex'))
  expect(api.transferToVendor).toHaveBeenCalledWith('s', 'codex')
  expect(container.querySelector('[role=dialog]')).toBeNull()
})

it('with no other account the menu links to adding one and keeps hand-off', async () => {
  const props = setup()
  props.state.spaces[0].identity.claudeAccountIds = ['a']
  useMoly.setState({ state: { ...props.state } })
  const { container } = render(createElement(SessionHeader, props))
  await click(pill(container))
  const menu = container.querySelector('[role=dialog]')
  expect(menu?.textContent).toContain('No other Claude account to switch to')
  expect(menu?.textContent).not.toContain(t('limits.switchTo'))
  await click(button(container, 'Add a Claude account to this space to switch'))
  expect(useMoly.getState()).toMatchObject({
    settingsView: 'general',
    settingsSpaceId: props.state.spaces[0].id,
    settingsFocus: 'identity'
  })
  expect(button(container, 'Hand off to Codex')).toBeTruthy()
})

it('a superseded session offers no switch or hand-off', async () => {
  const props = setup({ supersededBy: 'next' })
  const { container } = render(createElement(SessionHeader, props))
  await click(pill(container))
  const menu = container.querySelector('[role=dialog]')
  expect(menu?.querySelectorAll('.detail-row')).toHaveLength(2)
  expect(menu?.textContent).not.toContain(t('limits.switchTo'))
  expect(menu?.querySelector('[role=switch]')).toBeNull()
})
