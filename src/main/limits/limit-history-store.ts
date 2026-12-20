import { readFile } from 'node:fs/promises'
import { t } from '../../renderer/src/strings/t'
import type { AccountLimitHistory, LimitHistory, LimitSnapshot } from '../../shared/types'
import { writeAtomically } from '../atomic-write'
import { codeOf, unlessCode } from '../errno'
import { forget, parseLimitHistory, prune, record } from './limit-history'

const WRITE_EVERY_MS = 5 * 60 * 1000

export interface LimitHistoryStoreDeps {
  file: string
  // The accounts that exist now: history of any other account is dropped.
  accountIds: () => readonly string[]
  report: (message: string) => void
}

export class LimitHistoryStore {
  private history: LimitHistory = {}
  private queue: Promise<void> = Promise.resolve()
  private timer?: ReturnType<typeof setTimeout>
  private dirty = false
  private writable = true

  constructor(private readonly deps: LimitHistoryStoreDeps) {}

  // Must finish before the first reading is recorded, or the file would be overwritten.
  async load(): Promise<void> {
    try {
      const text = await unlessCode('ENOENT', null, readFile(this.deps.file, 'utf8'))
      this.history = prune(parseLimitHistory(text === null ? {} : parseJson(text)), Date.now())
    } catch (error) {
      // An unreadable file is left as it is rather than replaced by an empty one.
      this.writable = false
      this.deps.report(t('limits.historyReadFailed', { code: codeOf(error) }))
      return
    }
    const ids = this.deps.accountIds()
    for (const accountId of Object.keys(this.history)) {
      if (!ids.includes(accountId)) this.forget(accountId)
    }
  }

  record(snapshots: LimitSnapshot[]): void {
    // A removed account can still be listed by the limits until they reconcile.
    const ids = this.deps.accountIds()
    const next = record(
      this.history,
      snapshots.filter(({ accountId }) => ids.includes(accountId)),
      Date.now()
    )
    if (next === this.history) return
    this.history = next
    this.markDirty()
  }

  read(accountId: string): AccountLimitHistory {
    return this.history[accountId] ?? {}
  }

  forget(accountId: string): void {
    if (!(accountId in this.history)) return
    this.history = forget(this.history, accountId)
    this.markDirty()
  }

  flush(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    const next = this.queue.then(() => this.write())
    this.queue = next
    return next
  }

  private markDirty(): void {
    this.dirty = true
    if (this.timer) return
    this.timer = setTimeout(() => void this.flush(), WRITE_EVERY_MS)
    this.timer.unref()
  }

  // A failed write leaves the history dirty: the next change or the quit tries again.
  private async write(): Promise<void> {
    if (!this.dirty || !this.writable) return
    this.history = prune(this.history, Date.now())
    const snapshot = this.history
    try {
      await writeAtomically(this.deps.file, JSON.stringify(snapshot))
      if (this.history === snapshot) this.dirty = false
    } catch (error) {
      this.deps.report(t('limits.historyWriteFailed', { code: codeOf(error) }))
    }
  }
}

// An unparsable file starts empty, the same as a missing one.
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}
