import type { AgentKind } from '../../shared/types'
import type { LaunchPhase } from '../launch'

export type StartPhase =
  | 'chat'
  | 'update'
  | 'launchers'
  | 'env'
  | LaunchPhase
  | 'guard'
  | 'spawn'
  | 'initialize'
  | 'load'
  | 'new'
  | 'fork'
  | 'merge'
  | 'options'

// How long each phase of one agent start took, as one diagnostic log line. The line carries ids,
// phase names and durations only: never a prompt, chat text, path or secret.
export class StartTrace {
  private readonly began: number
  private readonly spent = new Map<StartPhase, number>()
  private shownAfter: number | null = null

  constructor() {
    this.began = Date.now()
  }

  begin(phase: StartPhase): () => void {
    const at = Date.now()
    return () => this.spent.set(phase, (this.spent.get(phase) ?? 0) + Date.now() - at)
  }

  async time<T>(phase: StartPhase, work: () => Promise<T>): Promise<T> {
    const end = this.begin(phase)
    try {
      return await work()
    } finally {
      end()
    }
  }

  // Transcript availability in main; renderer delivery is not measured here.
  shown(): void {
    this.shownAfter ??= Date.now() - this.began
  }

  line({ sessionId, agent, ok }: { sessionId: string; agent: AgentKind; ok: boolean }): string {
    return [
      new Date(this.began).toISOString(),
      'start',
      `session=${sessionId}`,
      `agent=${agent}`,
      ok ? 'ok' : 'failed',
      `total=${Date.now() - this.began}ms`,
      ...[...this.spent].map(([phase, ms]) => `${phase}=${ms}ms`),
      `shown=${this.shownAfter === null ? 'none' : `${this.shownAfter}ms`}`
    ].join(' ')
  }
}
