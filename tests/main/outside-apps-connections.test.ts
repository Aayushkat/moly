import { createHash, randomBytes } from 'node:crypto'
import { expect, it } from 'vitest'
import type { OutsideAppConnection } from '../../src/shared/types'
import {
  connect,
  disconnect,
  findConnectionByToken,
  noteCall
} from '../../src/main/outside-apps/connections'

const now = new Date('2026-12-10T09:12:34.567Z')
const app = { id: 'app', label: 'Claude', spaceId: 'space' }

it('returns a 32-byte token once and retains only its SHA-256 hash', () => {
  const bytes = randomBytes(32)
  const original: OutsideAppConnection[] = []
  const { connections, token } = connect(original, app, bytes, now)
  expect(token).toBe(bytes.toString('hex'))
  expect(Buffer.from(token, 'hex')).toHaveLength(32)
  expect(connections).toEqual([
    {
      ...app,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      createdAt: now.toISOString(),
      lastCalledAt: null
    }
  ])
  expect(JSON.stringify(connections)).not.toContain(token)
  expect(original).toEqual([])
  expect(() => connect([], app, new Uint8Array(31), now)).toThrow(RangeError)
})

it('authenticates the matching app and revokes only its token on disconnect', () => {
  const first = connect([], app, new Uint8Array(32).fill(1), now)
  const second = connect(
    first.connections,
    { ...app, id: 'other' },
    new Uint8Array(32).fill(2),
    now
  )
  expect(findConnectionByToken(second.connections, first.token)?.id).toBe('app')
  expect(findConnectionByToken(second.connections, second.token)?.id).toBe('other')
  for (const token of ['', 'wrong', first.token.slice(1)]) {
    expect(findConnectionByToken(second.connections, token)).toBeUndefined()
  }
  const remaining = disconnect(second.connections, app.id)
  expect(findConnectionByToken(remaining, first.token)).toBeUndefined()
  expect(findConnectionByToken(remaining, second.token)?.id).toBe('other')
  expect(second.connections).toHaveLength(2)
})

it('records calls to the minute and returns the same list when no save is needed', () => {
  const { connections } = connect([], app, new Uint8Array(32), now)
  const called = noteCall(connections, app.id, now)
  expect(called[0].lastCalledAt).toBe('2026-12-10T09:12:00.000Z')
  expect(connections[0].lastCalledAt).toBeNull()
  expect(noteCall(called, app.id, new Date('2026-12-10T09:12:59Z'))).toBe(called)
  expect(noteCall(called, app.id, new Date('2026-12-10T09:11:00Z'))).toBe(called)
  expect(noteCall(called, 'missing', now)).toBe(called)
  const next = noteCall(called, app.id, new Date('2026-12-10T09:13:00Z'))
  expect(next[0].lastCalledAt).toBe('2026-12-10T09:13:00.000Z')
})
