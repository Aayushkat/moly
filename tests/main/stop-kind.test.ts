import { describe, expect, it } from 'vitest'
import { stopKindOf } from '../../src/main/limits/live-event'

describe('stopKindOf', () => {
  const coded = (code: string): Error => Object.assign(new Error('failed'), { code })

  it('reads a full disk and a lost network from any error, with or without an agent', () => {
    expect(stopKindOf(coded('ENOSPC'))).toBe('no-room')
    for (const code of ['ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN'])
      expect(stopKindOf(coded(code))).toBe('connection')
    expect(stopKindOf(new Error('getaddrinfo ENOTFOUND github.com'))).toBe('connection')
  })

  it("reads an agent's limit and sign-in errors", () => {
    expect(stopKindOf({ message: 'x', data: { errorKind: 'rate_limit' } }, 'claude')).toBe('limit')
    expect(stopKindOf({ message: 'x', data: { codexErrorInfo: 'unauthorized' } }, 'codex')).toBe(
      'needs-author'
    )
  })

  it('leaves anything else as other', () => {
    expect(stopKindOf(new Error('boom'), 'claude')).toBe('other')
    expect(stopKindOf({ message: 'x', data: { errorKind: 'rate_limit' } })).toBe('other')
    expect(stopKindOf(null, 'codex')).toBe('other')
  })
})
