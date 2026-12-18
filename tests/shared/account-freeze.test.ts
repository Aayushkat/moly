import { expect, it } from 'vitest'
import {
  activeFreeze,
  expiredFreezeIds,
  frozenEverywhere,
  frozenIn,
  isAccountFrozen,
  nextFreezeExpiry
} from '../../src/shared/account-freeze'
import type { AccountFreeze, AiAccount } from '../../src/shared/types'

const now = Date.parse('2026-11-16T12:00:00Z')
const later = '2026-11-17T14:00:00Z'
const earlier = '2026-11-16T11:00:00Z'

function account(id: string, freeze?: AccountFreeze): AiAccount {
  return { id, vendor: 'claude', label: id, configDir: '/x', email: null, createdAt: '', freeze }
}

it('a freeze until unfrozen has no end; a timed one ends at its reset', () => {
  expect(activeFreeze(account('a', { spaceId: null, until: null }), now)).not.toBeNull()
  expect(activeFreeze(account('a', { spaceId: null, until: later }), now)).not.toBeNull()
  expect(activeFreeze(account('a', { spaceId: null, until: earlier }), now)).toBeNull()
  expect(activeFreeze(account('a'), now)).toBeNull()
})

it('a space freeze covers only that space, an all-spaces freeze covers every space', () => {
  const here = account('a', { spaceId: 's1', until: null })
  expect(frozenIn(here, 's1', now)).toBe(true)
  expect(frozenIn(here, 's2', now)).toBe(false)
  expect(frozenEverywhere(here, now)).toBe(false)
  const all = account('a', { spaceId: null, until: null })
  expect(frozenIn(all, 's2', now)).toBe(true)
  expect(frozenEverywhere(all, now)).toBe(true)
})

it('an unknown account, such as the default login, is never frozen', () => {
  expect(isAccountFrozen({ aiAccounts: [] }, 'claude', 's1', now)).toBe(false)
})

it('finds freezes that passed while the app was closed and the next one to end', () => {
  const accounts = [
    account('old', { spaceId: null, until: earlier }),
    account('soon', { spaceId: null, until: later }),
    account('manual', { spaceId: 's1', until: null }),
    account('none')
  ]
  expect(expiredFreezeIds(accounts, now)).toEqual(['old'])
  expect(nextFreezeExpiry(accounts, now)).toBe(Date.parse(later))
  expect(nextFreezeExpiry([account('manual', { spaceId: null, until: null })], now)).toBeNull()
})
