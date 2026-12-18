import type { SessionManager } from '../agents/session-manager'

// Without a cap, a server that keeps dying could keep the agent busy and spend tokens.
export const MAX_NOTE_WAKES_WITHOUT_HUMAN = 3

// A working agent hears a note after its current step; an idle one is not woken and gets it with its next turn.
export class AgentNotes {
  private readonly held = new Map<string, Set<string>>()
  private readonly wakes = new Map<string, number>()
  private readonly stopTurns: () => void

  constructor(
    private readonly sessions: Pick<SessionManager, 'isWorking' | 'enqueue' | 'beforeTurn'>
  ) {
    this.stopTurns = sessions.beforeTurn((sessionId, origins) => {
      if (origins.includes('user')) this.wakes.delete(sessionId)
      const notes = [...(this.held.get(sessionId) ?? [])]
      this.held.delete(sessionId)
      return notes
    })
  }

  deliver(sessionId: string, text: string): void {
    const wakes = this.wakes.get(sessionId) ?? 0
    if (this.sessions.isWorking(sessionId) && wakes < MAX_NOTE_WAKES_WITHOUT_HUMAN) {
      this.wakes.set(sessionId, wakes + 1)
      this.sessions
        .enqueue(sessionId, { origin: 'message', text, startsTurn: true })
        .catch((error: unknown) => console.error('Delivering a note to an agent failed', error))
      return
    }
    this.held.set(sessionId, (this.held.get(sessionId) ?? new Set()).add(text))
  }

  // A held note no longer true, such as a stop the server has since recovered from, is dropped.
  withdraw(sessionId: string, text: string): boolean {
    return this.held.get(sessionId)?.delete(text) ?? false
  }

  reconcile(sessionIds: ReadonlySet<string>): void {
    for (const id of this.held.keys()) if (!sessionIds.has(id)) this.held.delete(id)
    for (const id of this.wakes.keys()) if (!sessionIds.has(id)) this.wakes.delete(id)
  }

  dispose(): void {
    this.stopTurns()
  }
}
