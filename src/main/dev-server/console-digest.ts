import { devServerAddress } from '../../shared/dev-url'
import { isLiveSession } from '../../shared/sessions'
import type { AppState } from '../../shared/types'
import { tEnglish } from '../../renderer/src/strings/t'
import { quotePage } from '../frontend/annotation'
import { CONSOLE_ERROR_CHARS } from '../frontend/console-errors'
import type { AgentNotes } from './agent-notes'

const DIGEST_WINDOW_MS = 30_000
const MAX_DISTINCT_ERRORS = 10

interface PendingDigest {
  errors: Map<string, number>
  timer: ReturnType<typeof setTimeout>
}

export class ConsoleDigest {
  private readonly windows = new Map<string, PendingDigest>()

  private readonly held = new Map<string, { text: string; errors: Map<string, number> }>()

  constructor(
    private readonly deps: {
      state: () => AppState
      notes: Pick<AgentNotes, 'deliver' | 'withdraw'>
    }
  ) {}

  record(sessionId: string, url: string, message: string): void {
    if (!devServerAddress(url) || !this.eligible(sessionId)) return
    let window = this.windows.get(sessionId)
    if (!window) {
      window = {
        errors: new Map(),
        timer: setTimeout(() => this.flush(sessionId), DIGEST_WINDOW_MS)
      }
      this.windows.set(sessionId, window)
    }
    const text = message.slice(0, CONSOLE_ERROR_CHARS)
    const count = window.errors.get(text)
    if (count !== undefined || window.errors.size < MAX_DISTINCT_ERRORS)
      window.errors.set(text, (count ?? 0) + 1)
  }

  forget(sessionId: string): void {
    const window = this.windows.get(sessionId)
    if (window) clearTimeout(window.timer)
    this.windows.delete(sessionId)
    const held = this.held.get(sessionId)
    if (held) this.deps.notes.withdraw(sessionId, held.text)
    this.held.delete(sessionId)
  }

  reconcile(): void {
    for (const id of new Set([...this.windows.keys(), ...this.held.keys()]))
      if (!this.eligible(id)) this.forget(id)
  }

  dispose(): void {
    for (const id of new Set([...this.windows.keys(), ...this.held.keys()])) this.forget(id)
  }

  private eligible(sessionId: string): boolean {
    const state = this.deps.state()
    const session = state.sessions.find(({ id }) => id === sessionId)
    return Boolean(
      session &&
      isLiveSession(session) &&
      state.tasks.some(({ id }) => id === session.taskId) &&
      !session.frontend &&
      session.preview?.open &&
      devServerAddress(session.preview.url ?? '')
    )
  }

  private flush(sessionId: string): void {
    const window = this.windows.get(sessionId)
    if (window) clearTimeout(window.timer)
    this.windows.delete(sessionId)
    if (!window || !this.eligible(sessionId)) {
      this.forget(sessionId)
      return
    }
    const held = this.held.get(sessionId)
    if (held && this.deps.notes.withdraw(sessionId, held.text)) {
      for (const [text, count] of window.errors) {
        if (held.errors.has(text) || held.errors.size < MAX_DISTINCT_ERRORS)
          held.errors.set(text, (held.errors.get(text) ?? 0) + count)
      }
      window.errors = held.errors
    }
    const errors = [...window.errors]
      .map(([text, count]) => `- ${count} × ${quotePage(text)}`)
      .join('\n')
    const text = tEnglish('prompts.pageErrors', { errors, seconds: DIGEST_WINDOW_MS / 1_000 })
    this.held.set(sessionId, { text, errors: window.errors })
    this.deps.notes.deliver(sessionId, text)
  }
}
