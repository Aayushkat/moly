// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { AppState, Session } from '../../src/shared/types'
import { defaultState } from '../../src/main/store'
import { SwitchBanner } from '../../src/renderer/src/components/SwitchBanner'
import { apply, useMoly } from '../../src/renderer/src/store'
import { sessionOf } from '../fixtures/session'
import { button, click, mockMoly, render } from '../fixtures/dom'

const initial = useMoly.getState()
function setup(toAccountId = 'b'): { state: AppState; session: Session } {
  const state = defaultState()
  const session = sessionOf('s', { accountId: 'a' })
  state.sessions = [session]
  state.spaces[0].identity.claudeAccountIds = ['a', 'b']
  state.aiAccounts = ['a', 'b'].map((id) => ({
    id,
    vendor: 'claude',
    label: id.toUpperCase(),
    configDir: `/${id}`,
    email: null,
    createdAt: ''
  }))
  useMoly.setState({
    state,
    limits: [
      {
        accountId: 'a',
        fiveHour: { usedPct: 99, resetsAt: null },
        weekly: null,
        stale: false,
        source: 'live-event',
        fetchedAt: ''
      }
    ]
  })
  apply({ type: 'switch-offer', sessionId: 's', toAccountId, fromAccountId: 'a', usedPct: 99 })
  return { state, session }
}
const api = {
  switchAccount: vi.fn(async () => ({ mode: 'load', sessionId: 's' })),
  dismissSwitchOffer: vi.fn(async () => {}),
  transferToVendor: vi.fn(async () => ({ session: sessionOf('next') }))
}
beforeEach(() => {
  useMoly.setState(initial, true)
  vi.clearAllMocks()
  mockMoly(api)
})
it('shows used share and switches to the offered account', async () => {
  const { state, session } = setup()
  const view = render(createElement(SwitchBanner, { state, session }))
  expect(view.container.textContent).toContain('A is at 99% used. Continue on B?')
  await click(button(view.container, 'Switch'))
  expect(api.switchAccount).toHaveBeenCalledWith('s', 'b', false)
  expect(view.container.textContent).toBe('')
})
it('dismisses the offer through main and removes it locally', async () => {
  const props = setup()
  const view = render(createElement(SwitchBanner, props))
  await click(button(view.container, 'Not now'))
  expect(api.dismissSwitchOffer).toHaveBeenCalledWith('s')
  expect(view.container.textContent).toBe('')
})
it('retains the offer and reports a failed action', async () => {
  const props = setup()
  api.switchAccount.mockRejectedValueOnce(new Error('Switch cancelled'))
  const view = render(createElement(SwitchBanner, props))
  await click(button(view.container, 'Switch'))
  expect(view.container.textContent).toContain('Continue on B?')
  expect(useMoly.getState().actionErrors.s).toBe('Switch cancelled')
})
it('clears offers when the session moves to another account', () => {
  const { state, session } = setup()
  apply({ type: 'state', state: { ...state, sessions: [{ ...session, accountId: 'b' }] } })
  expect(useMoly.getState().switchOffers.s).toBeUndefined()
})
it('never shows a banner for a limit-hit session', () => {
  const { state, session } = setup()
  const limited: Session = {
    ...session,
    limitHit: {
      limitId: 'a',
      at: '2030-01-01T00:00:00.000Z',
      window: 'fiveHour',
      resetsAt: '',
      estimated: false,
      error: 'limit'
    }
  }
  const limitedState = { ...state, sessions: [limited] }
  act(() => apply({ type: 'state', state: limitedState }))
  const view = render(createElement(SwitchBanner, { state: limitedState, session: limited }))
  expect(view.container.textContent).toBe('')
})
it('asks before switching a working session; Cancel keeps the offer and the account', async () => {
  const { state, session } = setup()
  const working: Session = { ...session, status: 'running' }
  const view = render(createElement(SwitchBanner, { state, session: working }))
  await click(button(view.container, 'Switch'))
  const question = view.container.querySelector('dialog')
  if (!question) throw new Error('Missing question')
  expect(question.textContent).toContain('Stop the current work and continue on B?')
  await click(button(question, 'Cancel'))
  expect(view.container.querySelector('dialog')).toBeNull()
  expect(api.switchAccount).not.toHaveBeenCalled()
  expect(useMoly.getState().switchOffers.s).toBeDefined()
  await click(button(view.container, 'Switch'))
  const again = view.container.querySelector('dialog')
  if (!again) throw new Error('Missing question')
  await click(button(again, 'Switch'))
  expect(api.switchAccount).toHaveBeenCalledWith('s', 'b', true)
  expect(view.container.textContent).toBe('')
})

it.each(['signed-out', 'folder-missing'] as const)(
  'removes an existing offer when its target becomes %s and rejects a late offer',
  (state) => {
    const props = setup()
    const view = render(createElement(SwitchBanner, props))
    expect(view.container.textContent).toContain('Continue on B?')
    act(() =>
      apply({
        type: 'accounts-health',
        health: [{ kind: 'claude', id: 'b', state, detail: null, checkedAt: '' }]
      })
    )
    expect(view.container.textContent).toBe('')
    act(() =>
      apply({
        type: 'switch-offer',
        sessionId: 's',
        toAccountId: 'b',
        fromAccountId: 'a',
        usedPct: 99
      })
    )
    expect(view.container.textContent).toBe('')
    expect(useMoly.getState().switchOffers).toEqual({})
    expect(api.switchAccount).not.toHaveBeenCalled()
  }
)
