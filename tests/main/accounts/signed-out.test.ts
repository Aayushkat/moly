import { describe, expect, it } from 'vitest'
import { signedInAgain, withSignedOutSince } from '../../../src/main/accounts/signed-out'
import type { AccountHealth } from '../../../src/shared/types'

const health = (
  state: AccountHealth['state'],
  checkedAt: string,
  signedOutSince?: string
): AccountHealth => ({ kind: 'claude', id: 'a', state, detail: null, checkedAt, signedOutSince })

describe('withSignedOutSince', () => {
  it('stamps the first check that finds the account signed out', () => {
    expect(withSignedOutSince(health('ok', '1'), health('signed-out', '2')).signedOutSince).toBe(
      '2'
    )
    expect(withSignedOutSince(undefined, health('signed-out', '2')).signedOutSince).toBe('2')
  })
  it('keeps the first time while later checks confirm it', () => {
    const first = withSignedOutSince(health('ok', '1'), health('signed-out', '2'))
    expect(withSignedOutSince(first, health('signed-out', '3')).signedOutSince).toBe('2')
    expect(withSignedOutSince(first, health('folder-missing', '3')).signedOutSince).toBe('2')
  })
  it('clears it once the account is signed in or its state is unknown', () => {
    const out = health('signed-out', '2', '2')
    expect(withSignedOutSince(out, health('ok', '3', '2')).signedOutSince).toBeUndefined()
    expect(withSignedOutSince(out, health('unknown', '3')).signedOutSince).toBeUndefined()
  })
})

describe('signedInAgain', () => {
  it('is true only when a signed-out account is now signed in', () => {
    expect(signedInAgain(health('signed-out', '1'), health('ok', '2'))).toBe(true)
    expect(signedInAgain(health('ok', '1'), health('ok', '2'))).toBe(false)
    expect(signedInAgain(undefined, health('ok', '2'))).toBe(false)
    expect(signedInAgain(health('signed-out', '1'), health('signed-out', '2'))).toBe(false)
  })
})
