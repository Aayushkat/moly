import { createHash, timingSafeEqual } from 'node:crypto'
import type { OutsideAppConnection } from '../../shared/types'

function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest()
}

// The caller supplies randomBytes(32), a fresh id and the clock at the I/O boundary.
export function connect(
  connections: OutsideAppConnection[],
  app: Pick<OutsideAppConnection, 'id' | 'label' | 'spaceId'>,
  tokenBytes: Uint8Array,
  now: Date
): { connections: OutsideAppConnection[]; token: string } {
  if (tokenBytes.length !== 32) throw new RangeError('Expected 32 random token bytes')
  const token = Buffer.from(tokenBytes).toString('hex')
  const connection: OutsideAppConnection = {
    id: app.id,
    label: app.label,
    spaceId: app.spaceId,
    tokenHash: hashToken(token).toString('hex'),
    createdAt: now.toISOString(),
    lastCalledAt: null
  }
  return { connections: [...connections, connection], token }
}

export function disconnect(
  connections: OutsideAppConnection[],
  id: string
): OutsideAppConnection[] {
  return connections.filter((connection) => connection.id !== id)
}

export function findConnectionByToken(
  connections: OutsideAppConnection[],
  token: string
): OutsideAppConnection | undefined {
  const hash = hashToken(token)
  return connections.find((connection) => {
    const saved = Buffer.from(connection.tokenHash, 'hex')
    return saved.length === hash.length && timingSafeEqual(saved, hash)
  })
}

// Returning the same list lets callers skip StateStore.update and its disk/UI notifications.
export function noteCall(
  connections: OutsideAppConnection[],
  id: string,
  now: Date
): OutsideAppConnection[] {
  const minute = new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString()
  const connection = connections.find((entry) => entry.id === id)
  if (!connection || (connection.lastCalledAt !== null && connection.lastCalledAt >= minute))
    return connections
  return connections.map((entry) =>
    entry === connection ? { ...entry, lastCalledAt: minute } : entry
  )
}
