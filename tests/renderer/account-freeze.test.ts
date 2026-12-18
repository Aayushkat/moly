// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LimitsButton } from '../../src/renderer/src/components/LimitsButton'
import { resetTime } from '../../src/renderer/src/format'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import type { AccountFreeze, AppState } from '../../src/shared/types'
import { startLimits, startState } from '../fixtures/start-accounts'
import { sessionOf, taskOf } from '../fixtures/session'
import { button, click, get, limitsRowOf, mockMoly, render } from '../fixtures/dom'

const WEEKLY_RESET = '2030-01-05T10:00:00Z'
const trigger = (container: ParentNode): HTMLButtonElement =>
  get(container, 'button[aria-haspopup="dialog"]')
const initial = useMoly.getState()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-14T00:00:00Z'))
  useMoly.setState(initial, true)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function setup(options: { withThird?: boolean; frozen?: AccountFreeze } = {}): {
  state: AppState
  container: HTMLElement
  freezeAccount: ReturnType<typeof vi.fn>
  unfreezeAccount: ReturnType<typeof vi.fn>
  switchAccount: ReturnType<typeof vi.fn>
} {
  const state = startState()
  const space = state.spaces[0]
  if (options.withThird) {
    space.identity.claudeAccountIds = ['a', 'b', 'c']
    state.aiAccounts.push({ ...state.aiAccounts[1], id: 'c', label: 'C', configDir: '/c' })
  }
  state.tasks = [taskOf('t1', { projectId: 'p' }), taskOf('t2', { projectId: 'p' })]
  state.sessions = [
    sessionOf('s1', { taskId: 't1', accountId: 'a', status: 'running' }),
    sessionOf('s2', { taskId: 't2', accountId: 'a' })
  ]
  if (options.frozen) state.aiAccounts[0].freeze = options.frozen
  const limits = startLimits()
  if (options.withThird) limits.push({ ...limits[1], accountId: 'c' })
  const freezeAccount = vi.fn(async (_id: string, freeze: AccountFreeze) => {
    const next = structuredClone(state)
    next.aiAccounts[0].freeze = freeze
    return next
  })
  const unfreezeAccount = vi.fn(async () => state)
  const switchAccount = vi.fn(async (sessionId: string) => ({ mode: 'load', sessionId }))
  mockMoly({ freezeAccount, unfreezeAccount, switchAccount })
  useMoly.setState({ state, limits })
  const { container } = render(createElement(LimitsButton, { state, space }))
  return { state, container, freezeAccount, unfreezeAccount, switchAccount }
}

async function choose(container: HTMLElement, label: string, item: string): Promise<void> {
  if (!container.querySelector('.limits-popover')) await click(trigger(container))
  await click(button(container, t('limits.rowMenu', { account: label })))
  await click(button(container, item))
}
const freezeFrom = (container: HTMLElement, label: string): Promise<void> =>
  choose(container, label, t('limits.freeze.action'))
const frozenTagOf = (container: HTMLElement, label: string): string | undefined =>
  limitsRowOf(container, label).querySelector('.limits-tag')?.textContent ?? undefined
const radio = (container: HTMLElement, text: string): HTMLButtonElement => {
  const found = [...container.querySelectorAll<HTMLButtonElement>('button[role=radio]')].find(
    (item) => item.textContent === text
  )
  if (!found) throw new Error(`Missing choice: ${text}`)
  return found
}

it('asks the period and then the scope, with this space as the default', async () => {
  const { container, freezeAccount, state } = setup()
  await freezeFrom(container, 'A')
  const period = [...container.querySelectorAll('[role=radiogroup]')].map((group) =>
    [...group.querySelectorAll('button')].map((item) => item.textContent)
  )
  expect(period).toEqual([
    [
      t('limits.freeze.untilReset', { time: resetTime(WEEKLY_RESET) }),
      t('limits.freeze.untilUnfrozen')
    ],
    [t('limits.freeze.thisSpace'), t('limits.freeze.allSpaces')]
  ])
  expect(radio(container, t('limits.freeze.thisSpace')).getAttribute('aria-checked')).toBe('true')
  await click(button(container, t('limits.freeze.confirm')))
  expect(freezeAccount).toHaveBeenCalledWith('a', {
    spaceId: state.spaces[0].id,
    until: WEEKLY_RESET
  })
})

it('freezes until unfrozen in all spaces when asked to', async () => {
  const { container, freezeAccount } = setup()
  await freezeFrom(container, 'A')
  await click(radio(container, t('limits.freeze.untilUnfrozen')))
  await click(radio(container, t('limits.freeze.allSpaces')))
  await click(button(container, t('limits.freeze.confirm')))
  expect(freezeAccount).toHaveBeenCalledWith('a', { spaceId: null, until: null })
})

it('marks a frozen account in the list and shows how long it stays frozen', async () => {
  const { container, unfreezeAccount } = setup({
    frozen: { spaceId: null, until: new Date(2030, 0, 5, 12).toISOString() }
  })
  await click(trigger(container))
  expect(frozenTagOf(container, 'A')).toBe('❄ until Sat')
  expect(frozenTagOf(container, 'B')).toBeUndefined()
  await choose(container, 'A', t('limits.freeze.unfreeze'))
  expect(unfreezeAccount).toHaveBeenCalledWith('a')
})

it('reads plain Frozen when frozen until unfrozen and ignores a freeze for another space', async () => {
  const { container } = setup({ frozen: { spaceId: null, until: null } })
  await click(trigger(container))
  expect(frozenTagOf(container, 'A')).toBe(t('limits.frozenTag.plain'))
})

it('shows no freeze in a space the freeze does not cover', async () => {
  const { container } = setup({ frozen: { spaceId: 'elsewhere', until: null } })
  await click(trigger(container))
  expect(frozenTagOf(container, 'A')).toBeUndefined()
})

it('lists the account as active again once the freeze has passed', async () => {
  const { container } = setup({ frozen: { spaceId: null, until: '2026-11-13T00:00:00Z' } })
  await click(trigger(container))
  expect(frozenTagOf(container, 'A')).toBeUndefined()
})

it('asks once to move every running session to the account with the most left, and moves them as a switch', async () => {
  const { container, switchAccount } = setup()
  await freezeFrom(container, 'A')
  await click(button(container, t('limits.freeze.confirm')))
  expect(container.querySelector('.limits-popover')).toBeNull()
  expect(trigger(container).getAttribute('aria-expanded')).toBe('false')
  expect(container.textContent).toContain('Move 2 sessions to B (70% left)?')
  expect(switchAccount).not.toHaveBeenCalled()
  await click(button(container, t('limits.freeze.move')))
  expect(switchAccount.mock.calls).toEqual([
    ['s1', 'b', true],
    ['s2', 'b', false]
  ])
})

it('moves nothing on Keep them', async () => {
  const { container, switchAccount } = setup()
  await freezeFrom(container, 'A')
  await click(button(container, t('limits.freeze.confirm')))
  await click(button(container, t('limits.freeze.keep')))
  expect(switchAccount).not.toHaveBeenCalled()
  expect(container.querySelector('dialog')).toBeNull()
})

it('lets another account be chosen before moving', async () => {
  const { container, switchAccount } = setup({ withThird: true })
  await freezeFrom(container, 'A')
  await click(button(container, t('limits.freeze.confirm')))
  await click(button(container, t('limits.freeze.chooseAnother')))
  await click(button(container, t('limits.freeze.moveTo', { label: 'C' })))
  expect(container.textContent).toContain('Move 2 sessions to C (70% left)?')
  await click(button(container, t('limits.freeze.move')))
  expect(switchAccount.mock.calls.map(([, to]) => to)).toEqual(['c', 'c'])
})

it('says so and leaves the sessions when no other account can take them', async () => {
  const { container, switchAccount } = setup()
  const state = useMoly.getState().state
  if (!state) throw new Error('Missing state')
  state.aiAccounts[1].freeze = { spaceId: null, until: null }
  useMoly.setState({ state: { ...state } })
  await freezeFrom(container, 'A')
  await click(button(container, t('limits.freeze.confirm')))
  expect(container.textContent).toContain(t('limits.freeze.noOther', { vendor: 'Claude' }))
  expect(container.querySelector('dialog')).toBeNull()
  expect(switchAccount).not.toHaveBeenCalled()
})

it('shows a refusal to replace a freeze in another space', async () => {
  const { container, freezeAccount } = setup({ frozen: { spaceId: 'elsewhere', until: null } })
  freezeAccount.mockRejectedValueOnce(new Error(t('errors.freezeElsewhere')))
  await freezeFrom(container, 'A')
  await click(button(container, t('limits.freeze.confirm')))
  expect(container.querySelector('[role=alert]')?.textContent).toBe(t('errors.freezeElsewhere'))
  expect(container.querySelector('dialog')).toBeNull()
})

it('opens the freeze choices right under the account row, with the first choice focused', async () => {
  const { container } = setup()
  await freezeFrom(container, 'A')
  const form = limitsRowOf(container, 'A').nextElementSibling
  expect(form?.querySelector('[role=radiogroup]')).not.toBeNull()
  expect(document.activeElement).toBe(
    radio(container, t('limits.freeze.untilReset', { time: resetTime(WEEKLY_RESET) }))
  )
  await click(button(container, t('common.cancel')))
  expect(container.querySelector('[role=radiogroup]')).toBeNull()
})

it('moves the running sessions of an account that stays unfrozen from Move sessions', async () => {
  const { container, freezeAccount, switchAccount } = setup()
  await choose(container, 'A', t('limits.moveSessions'))
  expect(freezeAccount).not.toHaveBeenCalled()
  expect(container.querySelector('.limits-popover')).toBeNull()
  expect(container.textContent).toContain('Move 2 sessions to B (70% left)?')
  await click(button(container, t('limits.freeze.move')))
  expect(switchAccount.mock.calls.map(([id, to]) => [id, to])).toEqual([
    ['s1', 'b'],
    ['s2', 'b']
  ])
})

it('says so when Move sessions finds no other account', async () => {
  const { container } = setup()
  const state = useMoly.getState().state
  if (!state) throw new Error('Missing state')
  state.aiAccounts[1].freeze = { spaceId: null, until: null }
  await choose(container, 'A', t('limits.moveSessions'))
  expect(
    limitsRowOf(container, 'A').parentElement?.querySelector('[role=alert]')?.textContent
  ).toBe(t('limits.freeze.noOther', { vendor: 'Claude' }))
})

it('disables Move sessions for an account with no running session', async () => {
  const { container } = setup()
  await click(trigger(container))
  await click(button(container, t('limits.rowMenu', { account: 'B' })))
  expect(button(container, t('limits.noSessionsToMove')).disabled).toBe(true)
})
