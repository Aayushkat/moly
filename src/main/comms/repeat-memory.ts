import { DUPLICATE_WINDOW_MS } from './guard'

interface Entry {
  promise: Promise<unknown>
  expiresAt: number
}

export class RepeatMemory {
  private readonly sessions = new Map<string, Map<string, Entry>>()

  async run<T>(
    sessionId: string,
    tool: string,
    input: unknown,
    action: () => Promise<T>
  ): Promise<T | (T & { repeated: true })> {
    const now = Date.now()
    for (const [id, entries] of this.sessions) {
      for (const [key, entry] of entries) {
        if (entry.expiresAt <= now) entries.delete(key)
      }
      if (entries.size === 0) this.sessions.delete(id)
    }
    const entries = this.sessions.get(sessionId) ?? new Map<string, Entry>()
    const key = JSON.stringify([tool, input])
    const previous = entries.get(key)
    if (previous) return { ...((await previous.promise) as T), repeated: true }

    const entry = { promise: Promise.resolve().then(action), expiresAt: Infinity }
    entries.set(key, entry)
    this.sessions.set(sessionId, entries)
    try {
      const result = await entry.promise
      entry.expiresAt = Date.now() + DUPLICATE_WINDOW_MS
      return result
    } catch (error) {
      entries.delete(key)
      if (entries.size === 0 && this.sessions.get(sessionId) === entries)
        this.sessions.delete(sessionId)
      throw error
    }
  }

  revoke(sessionId: string): void {
    this.sessions.delete(sessionId)
  }
}
