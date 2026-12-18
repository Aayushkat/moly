import { t, tEnglish } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import type { SessionManager } from '../agents/session-manager'
import type { StateStore } from '../store'
import { MAX_FINISH_WAKES_WITHOUT_HUMAN, type MessageGuard } from './guard'

export const FINISH_WAKE_WINDOW_MS = 3000

export class FinishWakes {
  private disposed = false
  private readonly windows = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; entries: Set<string> }
  >()

  constructor(
    private readonly d: {
      store: Pick<StateStore, 'get'>
      sessions: Pick<SessionManager, 'enqueue' | 'notice'>
      guard: MessageGuard
    }
  ) {}

  add(creator: string, entryId: string): void {
    if (this.disposed) return
    const window = this.windows.get(creator)
    if (window) {
      window.entries.add(entryId)
      return
    }
    const entries = new Set([entryId])
    const timer = setTimeout(() => {
      this.windows.delete(creator)
      void this.wake(creator, entries).catch((error: unknown) => {
        this.d.sessions.notice(creator, t('comms.finishWakeFailed', { message: messageOf(error) }))
      })
    }, FINISH_WAKE_WINDOW_MS)
    this.windows.set(creator, { timer, entries })
  }

  removed(ids: ReadonlySet<string>): void {
    for (const id of ids) {
      const window = this.windows.get(id)
      if (window) clearTimeout(window.timer)
      this.windows.delete(id)
    }
  }

  dispose(): void {
    this.disposed = true
    this.removed(new Set(this.windows.keys()))
  }

  private async wake(creator: string, entries: ReadonlySet<string>): Promise<void> {
    const state = this.d.store.get()
    const session = state.sessions.find(({ id }) => id === creator)
    if (!session || session.removing || session.supersededBy) return
    const results = state.pendingPrompts.filter(
      (prompt) =>
        prompt.sessionId === creator && prompt.status === 'queued' && entries.has(prompt.id)
    )
    if (results.length === 0) return
    const release = this.d.guard.reserveFinishWake(creator)
    if (!release) {
      this.d.sessions.notice(
        creator,
        t('comms.finishWakeLimit', { limit: MAX_FINISH_WAKES_WITHOUT_HUMAN })
      )
      return
    }
    try {
      await this.d.sessions.enqueue(creator, {
        origin: 'message',
        startsTurn: true,
        text: tEnglish('comms.finishWake', {
          results: results.map(({ text }) => text).join('\n\n')
        })
      })
    } catch (error) {
      release()
      throw error
    }
  }
}
