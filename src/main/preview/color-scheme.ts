import { rekey } from '../../shared/rekey'
import type { MolyEvent, PreviewScheme, SchemeState } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { assemblePageScript, runInPage } from './page-script'
import { applyColorScheme, rewriteMedia, type SchemeCounts } from './color-scheme-page'

const APPLY_MS = 5_000

export interface SchemeContents {
  executeJavaScript(code: string): Promise<unknown>
  isDestroyed(): boolean
  on(event: 'did-finish-load' | 'destroyed', listener: () => void): unknown
  removeListener(event: 'did-finish-load' | 'destroyed', listener: () => void): unknown
}

interface Entry {
  wc: SchemeContents
  scheme: PreviewScheme
  cleanup: () => void
}

function isCounts(value: unknown): value is SchemeCounts {
  if (typeof value !== 'object' || value === null) return false
  const { rules, crossOrigin } = value as Record<string, unknown>
  return Number.isSafeInteger(rules) && Number.isSafeInteger(crossOrigin)
}

export class ColorSchemeOverride {
  private readonly entries = new Map<string, Entry>()
  // Per session, the operation whose result may publish or drop the watcher; older ones finish quietly.
  private readonly latest = new Map<string, number>()
  private operations = 0

  constructor(
    private readonly deps: {
      webContentsFor: (sessionId: string) => SchemeContents | null
      emit: (event: MolyEvent) => void
    }
  ) {}

  moveSession(from: string, to: string): void {
    rekey(this.entries, from, to)
    rekey(this.latest, from, to)
  }

  async set(sessionId: string, scheme: PreviewScheme | null): Promise<SchemeState> {
    const wc = this.deps.webContentsFor(sessionId)
    if (scheme === null) {
      const operation = this.begin(sessionId)
      this.drop(sessionId)
      if (!wc || wc.isDestroyed()) return this.settle(sessionId, operation, off(sessionId, null))
      return this.settle(sessionId, operation, await this.run(sessionId, operation, wc, null))
    }
    if (!wc || wc.isDestroyed()) throw new Error(t('frontend.noPreview'))
    const operation = this.begin(sessionId)
    this.watch(sessionId, wc, scheme)
    return this.settle(sessionId, operation, await this.run(sessionId, operation, wc, scheme))
  }

  private begin(sessionId: string): number {
    this.latest.set(sessionId, ++this.operations)
    return this.operations
  }

  private isLatest(sessionId: string, operation: number): boolean {
    return this.latest.get(sessionId) === operation
  }

  private settle(sessionId: string, operation: number, state: SchemeState): SchemeState {
    sessionId = [...this.latest].find(([, value]) => value === operation)?.[0] ?? sessionId
    state = { ...state, sessionId }
    if (!this.isLatest(sessionId, operation)) return state
    if (state.scheme === null) this.latest.delete(sessionId)
    return this.publish(state)
  }

  private watch(sessionId: string, wc: SchemeContents, scheme: PreviewScheme): void {
    const entry = this.entries.get(sessionId)
    if (entry?.wc === wc) {
      entry.scheme = scheme
      return
    }
    this.drop(sessionId)
    const owner = (): string =>
      [...this.entries].find(([, value]) => value === watched)?.[0] ?? sessionId
    const loaded = (): void => {
      const sessionId = owner()
      const current = this.entries.get(sessionId)
      if (current?.wc !== wc) return
      const operation = this.begin(sessionId)
      void this.run(sessionId, operation, wc, current.scheme).then((state) =>
        this.settle(sessionId, operation, state)
      )
    }
    const destroyed = (): void => {
      const sessionId = owner()
      this.drop(sessionId)
      this.latest.delete(sessionId)
      this.publish(off(sessionId, null))
    }
    wc.on('did-finish-load', loaded)
    wc.on('destroyed', destroyed)
    const watched: Entry = {
      wc,
      scheme,
      cleanup: () => {
        wc.removeListener('did-finish-load', loaded)
        wc.removeListener('destroyed', destroyed)
      }
    }
    this.entries.set(sessionId, watched)
  }

  private drop(sessionId: string): void {
    this.entries.get(sessionId)?.cleanup()
    this.entries.delete(sessionId)
  }

  // A failed apply drops the watcher and reports Off; a timed-out call cannot be cancelled in the page.
  private async run(
    sessionId: string,
    operation: number,
    wc: SchemeContents,
    scheme: PreviewScheme | null
  ): Promise<SchemeState> {
    let reply: unknown
    try {
      reply = await runInPage(
        wc,
        assemblePageScript([rewriteMedia, applyColorScheme], applyColorScheme.name, [scheme]),
        APPLY_MS
      )
    } catch {
      return this.fail(sessionId, operation, scheme, t('preview.schemeFailed'))
    }
    if (!isCounts(reply))
      return this.fail(sessionId, operation, scheme, t('preview.schemeUnreadable'))
    return { sessionId, scheme, rules: reply.rules, crossOrigin: reply.crossOrigin, notice: null }
  }

  private fail(
    sessionId: string,
    operation: number,
    scheme: PreviewScheme | null,
    notice: string
  ): SchemeState {
    sessionId = [...this.latest].find(([, value]) => value === operation)?.[0] ?? sessionId
    if (scheme !== null && this.isLatest(sessionId, operation)) this.drop(sessionId)
    return off(sessionId, notice)
  }

  private publish(scheme: SchemeState): SchemeState {
    this.deps.emit({ type: 'preview-scheme', scheme })
    return scheme
  }
}

function off(sessionId: string, notice: string | null): SchemeState {
  return { sessionId, scheme: null, rules: 0, crossOrigin: 0, notice }
}
