import { describe, expect, it } from 'vitest'
import { sameAccount, type AccountIdentity } from '../../src/main/accounts/identity'

const id = (
  accountId: string | null,
  email: string | null,
  organisation: string | null
): AccountIdentity => ({
  accountId,
  email,
  organisation
})

describe('sameAccount', () => {
  it('matches Codex by ChatGPT account id only', () => {
    expect(sameAccount('codex', id('a', null, null), id('a', null, null))).toBe(true)
    expect(sameAccount('codex', id('a', null, null), id('b', null, null))).toBe(false)
    expect(sameAccount('codex', id(null, null, null), id(null, null, null))).toBe(false)
  })

  it('matches Claude by email ignoring case, unless both organisations are known and differ', () => {
    expect(sameAccount('claude', id(null, 'A@x.test', 'o1'), id(null, 'a@x.test', 'o1'))).toBe(true)
    expect(sameAccount('claude', id(null, 'a@x.test', null), id(null, 'a@x.test', 'o1'))).toBe(true)
    expect(sameAccount('claude', id(null, 'a@x.test', 'o1'), id(null, 'a@x.test', 'o2'))).toBe(
      false
    )
    expect(sameAccount('claude', id(null, 'a@x.test', 'o1'), id(null, 'b@x.test', 'o1'))).toBe(
      false
    )
    expect(sameAccount('claude', id(null, null, 'o1'), id(null, null, 'o1'))).toBe(false)
  })
})
