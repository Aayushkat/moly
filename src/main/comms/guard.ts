export const MAX_MESSAGES_PER_MINUTE = 6
export const THROTTLE_WINDOW_MS = 60_000
export const DUPLICATE_WINDOW_MS = 600_000
export const MAX_WAKES_WITHOUT_HUMAN = 8
export const MAX_FINISH_WAKES_WITHOUT_HUMAN = 30

export class MessageGuard {
  private readonly messages = new Map<string, { to: string; text: string; at: number }[]>()
  private readonly wakes = new Map<string, Set<symbol>>()

  private readonly finishWakes = new Map<string, Set<symbol>>()

  check(
    from: string,
    to: string,
    text: string,
    now: number,
    allowDuplicate = false
  ): 'ok' | 'throttled' | 'duplicate' {
    const entries = (this.messages.get(from) ?? []).filter(
      ({ at }) => now - at < DUPLICATE_WINDOW_MS
    )
    this.messages.set(from, entries)
    if (!allowDuplicate && entries.some((entry) => entry.to === to && entry.text === text))
      return 'duplicate'
    if (entries.filter(({ at }) => now - at < THROTTLE_WINDOW_MS).length >= MAX_MESSAGES_PER_MINUTE)
      return 'throttled'
    entries.push({ to, text, at: now })
    return 'ok'
  }

  forget(from: string, to: string, text: string): void {
    const entries = this.messages.get(from)
    if (!entries) return
    const index = entries.findLastIndex((entry) => entry.to === to && entry.text === text)
    if (index !== -1) entries.splice(index, 1)
  }

  reserveWake(to: string): (() => void) | null {
    return this.reserve(this.wakes, to, MAX_WAKES_WITHOUT_HUMAN)
  }

  reserveFinishWake(to: string): (() => void) | null {
    return this.reserve(this.finishWakes, to, MAX_FINISH_WAKES_WITHOUT_HUMAN)
  }

  private reserve(
    counts: Map<string, Set<symbol>>,
    to: string,
    limit: number
  ): (() => void) | null {
    const wakes = counts.get(to) ?? new Set<symbol>()
    if (wakes.size >= limit) return null
    const wake = Symbol()
    wakes.add(wake)
    counts.set(to, wakes)
    return () => {
      wakes.delete(wake)
    }
  }

  removed(ids: ReadonlySet<string>): void {
    for (const id of ids) {
      this.messages.delete(id)
      this.wakes.delete(id)
      this.finishWakes.delete(id)
    }
    for (const [id, entries] of this.messages)
      this.messages.set(
        id,
        entries.filter((entry) => !ids.has(entry.to))
      )
  }

  humanPrompted(sessionId: string): void {
    this.wakes.delete(sessionId)
    this.finishWakes.delete(sessionId)
  }
}
