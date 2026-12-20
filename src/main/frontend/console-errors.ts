import type { WebContents } from 'electron'
import type { ConsoleWindow, MolyEvent, PromptReceipt } from '../../shared/types'
import { t, tEnglish } from '../../renderer/src/strings/t'
import type { SessionManager } from '../agents/session-manager'
import type { StateStore } from '../store'
import { quotePage } from './annotation'
import type { FrontendBatches } from './batch'
import type { DirectEdits } from './edit-session'

export const MAX_CONSOLE_ERRORS = 20
export const CONSOLE_ERROR_CHARS = 500

interface Entry {
  window: ConsoleWindow
  stop: () => void
}

export class ConsoleErrors {
  private readonly entries = new Map<string, Entry>()
  private readonly unsubscribe: (() => void)[]

  constructor(
    private readonly deps: {
      webContentsFor: (sessionId: string) => WebContents | null
      emit: (event: MolyEvent) => void
      sessions: Pick<SessionManager, 'beforeDispatch'>
      edits: Pick<DirectEdits, 'onWrite'>
      store: Pick<StateStore, 'get'>
      batches: Pick<FrontendBatches, 'sendText'>
    }
  ) {
    this.unsubscribe = [
      // AgentTurns' beforeDispatch pushes the open turn, so it must subscribe first in main/index.ts.
      deps.sessions.beforeDispatch(async (sessionId) => {
        const state = deps.store.get()
        const turn = state.agentTurns.findLast(
          (turn) => turn.sessionId === sessionId && turn.frontend && turn.endedAt === null
        )
        if (!turn) return
        this.open(sessionId, { kind: 'batch', turnId: turn.id })
      }),
      deps.edits.onWrite((sessionId, editId) => this.open(sessionId, { kind: 'edit', editId }))
    ]
  }

  send(sessionId: string): Promise<PromptReceipt> {
    const entry = this.entries.get(sessionId)
    if (!entry || entry.window.errors.length === 0)
      return Promise.reject(new Error(t('frontend.noConsoleErrors')))
    const errors = [...entry.window.errors]
    return this.deps.batches
      .sendText(
        sessionId,
        tEnglish('frontend.consolePrompt') + '\n- ' + errors.map(quotePage).join('\n- ')
      )
      .then((receipt) => {
        if (this.entries.get(sessionId) === entry) {
          entry.window.errors = entry.window.errors.filter((error) => !errors.includes(error))
          this.publish(entry)
        }
        return receipt
      })
  }

  dismiss(sessionId: string): void {
    const entry = this.entries.get(sessionId)
    if (!entry) return
    entry.window.errors = []
    this.publish(entry)
  }

  reconcile(sessionIds: ReadonlySet<string>): void {
    for (const id of this.entries.keys()) if (!sessionIds.has(id)) this.forget(id)
  }

  forget(sessionId: string): void {
    this.entries.get(sessionId)?.stop()
    this.entries.delete(sessionId)
  }

  dispose(): void {
    for (const stop of this.unsubscribe.splice(0)) stop()
    for (const sessionId of this.entries.keys()) this.forget(sessionId)
  }

  private open(sessionId: string, operation: ConsoleWindow['operation']): void {
    this.entries.get(sessionId)?.stop()
    const entry: Entry = {
      window: { sessionId, operation, errors: [] },
      stop: () => {}
    }
    this.entries.set(sessionId, entry)
    const wc = this.deps.webContentsFor(sessionId)
    if (wc && !wc.isDestroyed()) {
      const log = ({
        level,
        message
      }: Electron.Event<Electron.WebContentsConsoleMessageEventParams>): void => {
        if (level !== 'error') return
        const text = message.slice(0, CONSOLE_ERROR_CHARS)
        const errors = entry.window.errors
        if (errors.length >= MAX_CONSOLE_ERRORS || errors.includes(text)) return
        errors.push(text)
        this.publish(entry)
      }
      entry.stop = () => {
        wc.removeListener('console-message', log)
        wc.removeListener('destroyed', entry.stop)
      }
      wc.on('console-message', log)
      wc.once('destroyed', entry.stop)
    }
    this.publish(entry)
  }

  private publish(entry: Entry): void {
    this.deps.emit({
      type: 'frontend-console',
      window: { ...entry.window, errors: [...entry.window.errors] }
    })
  }
}
