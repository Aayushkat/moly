import { expect, it } from 'vitest'
import { accountName, defaultAccountName } from '../../src/main/accounts/names'
import { defaultState, normalizeState } from '../../src/main/store'
import type { AiAccount, Vendor } from '../../src/shared/types'

function account(label: string, vendor: Vendor = 'claude', email: string | null = null): AiAccount {
  return { id: label, label, vendor, email, configDir: '/fake', createdAt: '' }
}

it.each(['claude', 'codex', 'grok'] as const)(
  'uses the first free short name for %s, including after deletion',
  (vendor) => {
    const title = vendor[0].toUpperCase() + vendor.slice(1)
    const accounts = [
      account(`${title} 1`, vendor),
      account(`${title} 2`, vendor),
      account(`${title} 3`, vendor)
    ]
    expect(defaultAccountName([], vendor)).toBe(`${title} 1`)
    expect(defaultAccountName(accounts, vendor)).toBe(`${title} 4`)
    accounts.splice(1, 1)
    expect(defaultAccountName(accounts, vendor)).toBe(`${title} 2`)
  }
)

it('migrates email and old defaults once, reserves chosen names and preserves identity', () => {
  const state = defaultState()
  state.aiAccounts = [
    account('a@x.test', 'claude', 'a@x.test'),
    account('Claude account 9'),
    account('Claude 1'),
    account('Work'),
    account('Codex account 2', 'codex'),
    account('Grok account 1', 'grok')
  ]
  const migrated = normalizeState(state)
  expect(migrated.aiAccounts.map(({ label }) => label)).toEqual([
    'Claude 2',
    'Claude 3',
    'Claude 1',
    'Work',
    'Codex 1',
    'Grok 1'
  ])
  expect(migrated.aiAccounts[0]).toMatchObject({
    id: 'a@x.test',
    email: 'a@x.test',
    configDir: '/fake'
  })
  migrated.aiAccounts[0].label = 'a@x.test'
  migrated.aiAccounts[1].label = 'Claude account 9'
  expect(normalizeState(migrated).aiAccounts).toEqual(migrated.aiAccounts)
})

it('allows a name used by another agent and the unchanged name of the same account', () => {
  const accounts = [account('Work')]
  expect(accountName(accounts, 'codex', ' Work ')).toBe('Work')
  expect(accountName(accounts, 'claude', 'Work', 'Work')).toBe('Work')
})

it('limits trimmed account names to 80 characters', () => {
  expect(() => accountName([], 'claude', 'a'.repeat(81))).toThrow(
    'Account names can be at most 80 characters.'
  )
  expect(accountName([], 'claude', ` ${'a'.repeat(80)} `)).toBe('a'.repeat(80))
})

it('counts the length limit in characters, not UTF-16 units', () => {
  expect(accountName([], 'claude', '😀'.repeat(80))).toBe('😀'.repeat(80))
  expect(() => accountName([], 'claude', '😀'.repeat(81))).toThrow(
    'Account names can be at most 80 characters.'
  )
})

it('refuses names with control characters', () => {
  for (const value of ['two\nlines', 'tab\there', 'nul\u0000', 'esc\u001b[0m'])
    expect(() => accountName([], 'claude', value)).toThrow(
      'Account names cannot contain line breaks or other control characters.'
    )
})

it('compares names case-insensitively within one agent', () => {
  const accounts = [account('Claude 1')]
  expect(() => accountName(accounts, 'claude', 'claude 1')).toThrow(
    'Another account for this agent already uses that name.'
  )
  expect(accountName(accounts, 'claude', 'claude 1', 'Claude 1')).toBe('claude 1')
  expect(accountName(accounts, 'codex', 'claude 1')).toBe('claude 1')
})

it('skips a default name that differs from a used one only by case', () => {
  expect(defaultAccountName([account('claude 1')], 'claude')).toBe('Claude 2')
})
