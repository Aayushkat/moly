import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recentGhTokens, TOKEN_FRESH_MS } from '../../../src/main/accounts/recent-gh-tokens'

function reader(answers: (string | null | Error)[]): {
  read: (dir: string, login: string) => Promise<string | null>
  calls: string[]
} {
  const calls: string[] = []
  return {
    calls,
    read: async (dir, login) => {
      calls.push(`${dir} ${login}`)
      const answer = answers.shift() ?? null
      if (answer instanceof Error) throw answer
      return answer
    }
  }
}

describe('recentGhTokens', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads an account again only once its token is older than the fresh window', async () => {
    const { read, calls } = reader(['one', 'two'])
    const token = recentGhTokens(read)
    expect(await token('dir', 'login')).toBe('one')
    vi.setSystemTime(TOKEN_FRESH_MS - 1)
    expect(await token('dir', 'login')).toBe('one')
    vi.setSystemTime(TOKEN_FRESH_MS)
    expect(await token('dir', 'login')).toBe('two')
    expect(calls).toEqual(['dir login', 'dir login'])
  })

  it('gives calls made while a read is under way that same read', async () => {
    const { read, calls } = reader(['one'])
    const token = recentGhTokens(read)
    expect(await Promise.all([token('dir', 'login'), token('dir', 'login')])).toEqual([
      'one',
      'one'
    ])
    expect(calls).toHaveLength(1)
  })

  it('keeps each account apart', async () => {
    const { read, calls } = reader(['one', 'two'])
    const token = recentGhTokens(read)
    expect(await token('a', 'login')).toBe('one')
    expect(await token('b', 'login')).toBe('two')
    expect(calls).toEqual(['a login', 'b login'])
  })

  it('reads again at once after a read that found no token or failed', async () => {
    const { read, calls } = reader([null, new Error('gh failed'), 'signed in'])
    const token = recentGhTokens(read)
    expect(await token('dir', 'login')).toBeNull()
    await expect(token('dir', 'login')).rejects.toThrow('gh failed')
    expect(await token('dir', 'login')).toBe('signed in')
    expect(calls).toHaveLength(3)
  })
})
