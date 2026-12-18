import { randomBytes, timingSafeEqual } from 'node:crypto'

export class PreviewTokens {
  private readonly sessions = new Map<string, { token: Buffer; lifetime: AbortController }>()

  issue(sessionId: string): string {
    const token = randomBytes(32).toString('base64url')
    this.revoke(sessionId)
    this.sessions.set(sessionId, {
      token: Buffer.from(token),
      lifetime: new AbortController()
    })
    return token
  }

  lookup(token: string): { sessionId: string; signal: AbortSignal } | null {
    const candidate = Buffer.from(token)
    for (const [sessionId, entry] of this.sessions) {
      if (candidate.length === entry.token.length && timingSafeEqual(candidate, entry.token))
        return { sessionId, signal: entry.lifetime.signal }
    }
    return null
  }

  reconcile(sessionIds: ReadonlySet<string>): void {
    for (const sessionId of this.sessions.keys())
      if (!sessionIds.has(sessionId)) this.revoke(sessionId)
  }

  revoke(sessionId: string): void {
    const entry = this.sessions.get(sessionId)
    this.sessions.delete(sessionId)
    entry?.lifetime.abort()
  }
}
