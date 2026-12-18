import { defaultState } from '../../src/main/store'
import { describe, expect, it } from 'vitest'
import {
  accountLimits,
  decideSwitch,
  earliestReset,
  type AccountLimits,
  type SwitchInput
} from '../../src/main/limits/switch-policy'
import { defaultLimitId, type SwitchSettings } from '../../src/shared/types'

const settings: SwitchSettings = {
  thresholdPct: 2,
  autoSwitchSameVendor: false,
  autoContinueAtReset: false
}
const reset = new Date(2026, 10, 9, 14, 5).getTime()

function limits(
  remaining: Record<string, number | null> = {},
  paused: Record<string, number> = {},
  frozen: string[] = []
): AccountLimits {
  return {
    remaining: (id) => remaining[id] ?? null,
    exhaustedUntil: (id) => paused[id] ?? null,
    frozen: (id) => frozen.includes(id),
    label: (id) => id
  }
}

function input(overrides: Partial<SwitchInput> = {}): SwitchInput {
  return {
    trigger: 'turn-end',
    currentId: 'A',
    candidates: ['A', 'B'],
    ...limits({ A: 2, B: 50 }),
    needsSignIn: () => false,
    settings,
    ...overrides
  }
}

describe('decideSwitch', () => {
  it.each([null, 3])('does nothing at turn end with current remaining %s', (remaining) => {
    expect(decideSwitch(input({ ...limits({ A: remaining, B: 50 }) }))).toEqual({ kind: 'none' })
  })

  it.each([2, 1, 0])('offers an alternate at turn end with %s remaining', (remaining) => {
    expect(decideSwitch(input({ ...limits({ A: remaining, B: 50 }) }))).toEqual({
      kind: 'offer',
      toAccountId: 'B'
    })
  })

  it('automatically switches at threshold without continuing', () => {
    expect(decideSwitch(input({ settings: { ...settings, autoSwitchSameVendor: true } }))).toEqual({
      kind: 'switch',
      toAccountId: 'B',
      thenContinue: false
    })
  })

  it('never offers or switches to a frozen account', () => {
    const frozen = limits({ A: 2, B: 50, C: 40 }, {}, ['B'])
    expect(decideSwitch(input({ ...frozen, candidates: ['A', 'B', 'C'] }))).toEqual({
      kind: 'offer',
      toAccountId: 'C'
    })
    expect(
      decideSwitch(
        input({
          ...frozen,
          candidates: ['A', 'B'],
          settings: { ...settings, autoSwitchSameVendor: true }
        })
      )
    ).toEqual({ kind: 'none' })
  })

  it.each([false, true])('skips accounts needing sign-in (auto=%s)', (autoSwitchSameVendor) => {
    const blocked = input({
      candidates: ['A', 'B', 'C'],
      needsSignIn: (id) => id === 'B',
      settings: { ...settings, autoSwitchSameVendor }
    })
    expect(decideSwitch(blocked)).toMatchObject({
      kind: autoSwitchSameVendor ? 'switch' : 'offer',
      toAccountId: 'C'
    })
    expect(decideSwitch({ ...blocked, candidates: ['A', 'B'] })).toEqual({ kind: 'none' })
  })

  it('does nothing at turn end without an alternate', () => {
    expect(decideSwitch(input({ candidates: ['A'] }))).toEqual({ kind: 'none' })
  })

  it('switches and continues after exhaustion when automatic switching is enabled', () => {
    expect(
      decideSwitch(
        input({
          trigger: 'exhausted',
          ...limits({ A: null, B: 50 }),
          settings: { ...settings, autoSwitchSameVendor: true }
        })
      )
    ).toEqual({ kind: 'switch', toAccountId: 'B', thenContinue: true })
  })

  it('leaves exhaustion to the pause when switching is manual or no alternate is usable', () => {
    expect(decideSwitch(input({ trigger: 'exhausted' }))).toEqual({ kind: 'none' })
    expect(
      decideSwitch(
        input({
          trigger: 'exhausted',
          candidates: ['A'],
          ...limits({ A: null }),
          settings: { ...settings, autoSwitchSameVendor: true }
        })
      )
    ).toEqual({ kind: 'none' })
  })

  it('chooses an unknown-limits alternate only when no known one is usable', () => {
    const candidates = ['A', 'unknown', 'paused', 'threshold', 'known']
    expect(
      decideSwitch(
        input({
          candidates,
          ...limits({ A: 2, paused: 80, threshold: 2, known: 3 }, { paused: reset })
        })
      )
    ).toEqual({ kind: 'offer', toAccountId: 'known' })
    expect(
      decideSwitch(
        input({
          candidates,
          ...limits({ A: 2, paused: 80, threshold: 2, known: 1 }, { paused: reset })
        })
      )
    ).toEqual({ kind: 'offer', toAccountId: 'unknown' })
  })

  it('preserves candidate order among known usable accounts', () => {
    expect(
      decideSwitch(input({ candidates: ['B', 'C'], ...limits({ A: 2, B: 3, C: 90 }) }))
    ).toEqual({ kind: 'offer', toAccountId: 'B' })
  })

  it('preserves candidate order among unknown usable accounts', () => {
    expect(decideSwitch(input({ candidates: ['B', 'C'], ...limits({ A: 2 }) }))).toEqual({
      kind: 'offer',
      toAccountId: 'B'
    })
  })

  it('does nothing for the default login at threshold with no candidates', () => {
    const currentId = defaultLimitId('codex')
    expect(
      decideSwitch(input({ currentId, candidates: [], ...limits({ [currentId]: 2 }) }))
    ).toEqual({ kind: 'none' })
  })
})

describe('earliestReset', () => {
  it('picks B (+1h) over A (+2h), ignoring accounts without a reset', () => {
    expect(
      earliestReset(
        ['unknown', 'A', 'B'],
        limits(
          {},
          {
            A: reset + 7_200_000,
            B: reset + 3_600_000
          }
        ).exhaustedUntil
      )
    ).toEqual({ id: 'B', at: reset + 3_600_000 })
  })

  it('returns null without a known reset', () => {
    expect(earliestReset([], limits().exhaustedUntil)).toBeNull()
    expect(earliestReset(['A'], limits().exhaustedUntil)).toBeNull()
  })
})

it('checks account freezes in the session space and observes expiry', () => {
  const state = defaultState()
  state.aiAccounts.push({
    id: 'a',
    vendor: 'claude',
    label: 'A',
    email: null,
    configDir: '/a',
    createdAt: '',
    freeze: { spaceId: 'first', until: new Date(2000).toISOString() }
  })
  let now = 1000
  const service = { snapshot: () => null, exhaustedUntil: () => null }
  const first = accountLimits(state, service, () => now, 'first')
  const second = accountLimits(state, service, () => now, 'second')
  expect(first.frozen('a')).toBe(true)
  expect(second.frozen('a')).toBe(false)
  state.aiAccounts[0].freeze = { spaceId: null, until: new Date(2000).toISOString() }
  expect(second.frozen('a')).toBe(true)
  now = 2000
  expect(first.frozen('a')).toBe(false)
  expect(second.frozen('a')).toBe(false)
})
