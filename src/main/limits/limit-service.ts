import { resolveIdentity } from '../../shared/overrides'
import {
  defaultLimitId,
  LIMIT_WINDOWS,
  type AiAccount,
  type WindowStartStatus,
  type AppState,
  type LimitHit,
  type LimitSnapshot,
  type LimitWindow,
  type ModelWindow,
  type UsageFailureKind,
  type MolyEvent
} from '../../shared/types'
import { ProcessGroupTerminationError } from '../agents/process-group'
import { MAX_TIMER_MS } from '../deadline'
import { frozenEverywhere } from '../../shared/account-freeze'
import { MODEL_FAMILIES, type ModelFamily } from '../../shared/model-family'
import { pickAccountId } from '../identity'
import type { StateStore } from '../store'
import { parseClaudeRateLimit, type LiveRateLimit } from './live-event'
import { USAGE_READ_INTERVAL_MS } from '../../shared/read-cadence'
import { nextReadDelayMs, TRIPPED_POLL_MS } from './read-schedule'
import { usageFailure, type LimitTarget, type UsageResult } from './usage'
import { WindowStarter } from './window-starter'

export const CODEX_ACTIVE_POLL_MS = 300_000
export const TURN_END_MAX_AGE_MS = 300_000
export const UNKNOWN_RESET_MS = 3_600_000
const REFUSAL_WINDOW_MS = 900_000
const STAGGER_MS = 5_000

// family null: the whole account is used up; otherwise only that model family.
type ExhaustedHandler = (id: string, family: ModelFamily | null) => void

type ReadingWindows = Partial<Pick<LimitSnapshot, 'fiveHour' | 'weekly' | 'weeklyModels'>>

function withModelRow(rows: ModelWindow[] | undefined, row: ModelWindow): ModelWindow[] {
  return [...(rows ?? []).filter(({ family }) => family !== row.family), row].sort(
    (a, b) => MODEL_FAMILIES.indexOf(a.family) - MODEL_FAMILIES.indexOf(b.family)
  )
}

export function limitTargets(state: AppState): LimitTarget[] {
  const targets: LimitTarget[] = state.aiAccounts
    .filter(({ vendor }) => vendor !== 'grok')
    .map(({ id, vendor, configDir }) => ({ id, vendor, configDir }))
  const defaults = new Set<'claude' | 'codex'>()
  for (const project of state.projects) {
    const space = state.spaces.find(({ id }) => id === project.spaceId)
    if (!space) continue
    for (const vendor of ['claude', 'codex'] as const) {
      if (pickAccountId(resolveIdentity(space, project), vendor) === null) defaults.add(vendor)
    }
  }
  for (const { agent: vendor, accountId } of state.sessions) {
    if (accountId === null && vendor !== 'grok') defaults.add(vendor)
  }
  for (const vendor of ['claude', 'codex'] as const) {
    const id = defaultLimitId(vendor)
    if (defaults.has(vendor) && !targets.some((target) => target.id === id))
      targets.push({ id, vendor, configDir: null })
  }
  return targets
}

interface Poll {
  target: LimitTarget
  timer?: ReturnType<typeof setTimeout>
  pending?: Promise<LimitSnapshot | null>
  lastRead?: number
  nextAt: number
  unslowedDelay: number
  failureCount: number
  running: boolean
}

export class LimitService {
  private readonly exhaustedHandlers = new Set<ExhaustedHandler>()
  private readonly updateHandlers = new Set<() => void>()
  private readonly terminationFailures = new Map<string, ProcessGroupTerminationError>()
  private readonly failures = new Map<string, UsageFailureKind>()
  private readonly reads = new Map<
    Poll,
    { controller: AbortController; read: Promise<UsageResult> }
  >()
  private readonly windowStarts = new Map<string, WindowStartStatus>()
  private readonly readings = new Map<string, LimitSnapshot>()
  private readonly live = new Map<string, LiveRateLimit>()
  private readonly exhausted = new Map<string, number>()
  private readonly familyExhausted = new Map<string, Map<ModelFamily, number>>()
  private readonly grokResets = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly polls = new Map<string, Poll>()
  private readonly refusals = new Map<string, number>()
  private phase: 'idle' | 'polling' | 'stopped' = 'idle'
  private tripped = false
  private readonly now: () => number
  private readonly starter?: WindowStarter

  constructor(
    private readonly d: {
      store: StateStore
      emit: (e: MolyEvent) => void
      readClaude: (t: LimitTarget, signal: AbortSignal) => Promise<UsageResult>
      readCodex: (t: LimitTarget, signal: AbortSignal) => Promise<UsageResult>
      now?: () => number
      startWindow?: (account: AiAccount, signal: AbortSignal) => Promise<void>
      needsSignIn?: (id: string) => boolean
    }
  ) {
    this.now = d.now ?? Date.now
    if (d.startWindow)
      this.starter = new WindowStarter({
        now: this.now,
        interval: (id) => {
          const poll = this.polls.get(id)
          return poll ? this.interval(poll) : USAGE_READ_INTERVAL_MS
        },
        accounts: () => d.store.get().aiAccounts,
        refresh: (id) => this.refresh(id),
        healthy: (id) =>
          this.failure(id) === null && !this.terminationFailures.has(id) && !this.needsSignIn(id),
        frozen: (id) =>
          frozenEverywhere(
            d.store.get().aiAccounts.find((account) => account.id === id),
            this.now()
          ),
        running: (id) => this.polls.get(id)?.running ?? false,
        send: d.startWindow,
        status: (id, status) => this.setWindowStart(id, status)
      })
  }

  // Idempotent reconciliation also picks up accounts added while the app is open.
  start(): void {
    const starting = this.phase !== 'polling'
    this.phase = 'polling'
    const targets = limitTargets(this.d.store.get())
    let changed = false
    for (const [id, poll] of this.polls) {
      if (targets.some((t) => t.id === id)) continue
      clearTimeout(poll.timer)
      this.reads.get(poll)?.controller.abort()
      this.failures.delete(id)
      this.polls.delete(id)
      changed = this.readings.delete(id) || changed
      this.windowStarts.delete(id)
      this.live.delete(id)
      this.exhausted.delete(id)
      this.familyExhausted.delete(id)
    }
    for (const [id, timer] of this.grokResets) {
      if (this.d.store.get().aiAccounts.some((account) => account.id === id)) continue
      clearTimeout(timer)
      this.grokResets.delete(id)
      this.exhausted.delete(id)
      this.familyExhausted.delete(id)
      changed = this.readings.delete(id) || changed
    }
    for (const account of this.d.store.get().aiAccounts)
      if (account.vendor === 'grok' && !this.grokResets.has(account.id))
        this.restoreReached(account.id)
    for (const { id } of targets) if (!this.polls.has(id)) this.restoreReached(id)
    targets.forEach((target, index) => {
      if (!starting && this.polls.has(target.id)) return
      const poll = this.poll(target)
      this.schedule(
        poll,
        Math.max(index * STAGGER_MS, this.waiting(poll) ? poll.nextAt - this.now() : 0)
      )
    })
    if (changed) this.emit()
    this.starter?.reconcile()
  }

  wake(): void {
    this.starter?.wake()
  }

  async stop(): Promise<void> {
    this.phase = 'stopped'
    const stoppingStarter = this.starter?.stop()
    for (const poll of this.polls.values()) clearTimeout(poll.timer)
    for (const timer of this.grokResets.values()) clearTimeout(timer)
    this.grokResets.clear()
    this.polls.clear()
    for (const { controller } of this.reads.values()) controller.abort()
    const results = await Promise.allSettled([
      stoppingStarter,
      ...[...this.reads.values()].map(({ read }) => read)
    ])
    const failed = results.find(
      (result) =>
        result.status === 'rejected' && result.reason instanceof ProcessGroupTerminationError
    )
    if (failed?.status === 'rejected') throw failed.reason
    const retained = this.terminationFailures.values().next().value
    if (retained) throw retained
  }

  onExhausted(handler: ExhaustedHandler): () => void {
    this.exhaustedHandlers.add(handler)
    return () => {
      this.exhaustedHandlers.delete(handler)
    }
  }

  onUpdate(handler: () => void): () => void {
    this.updateHandlers.add(handler)
    return () => {
      this.updateHandlers.delete(handler)
    }
  }

  failure(id: string): UsageFailureKind | null {
    return this.failures.get(id) ?? null
  }

  // An account that has not read successfully yet has no reading; its failure still needs a place to show.
  all(): LimitSnapshot[] {
    const unread = [...this.polls.values()]
      .filter(({ target }) => this.failures.has(target.id) && !this.readings.has(target.id))
      .map((poll) => this.unreadReading(poll))
    return structuredClone([...this.readings.values(), ...unread].map((r) => this.view(r)))
  }
  snapshot(id: string): LimitSnapshot | null {
    const reading = this.readings.get(id)
    return reading ? structuredClone(this.view(reading)) : null
  }
  lastLive(id: string): LiveRateLimit | null {
    return structuredClone(this.live.get(id) ?? null)
  }
  usageSlowed(): boolean {
    return this.tripped
  }

  refresh(
    id: string,
    o: {
      maxAgeMs?: number
      // The user's refreshLimits reads at once, whatever the schedule.
      manual?: boolean
    } = {}
  ): Promise<LimitSnapshot | null> {
    if (this.phase === 'stopped' || this.terminationFailures.has(id))
      return Promise.resolve(this.snapshot(id))
    const target = this.target(id)
    if (!target) return Promise.resolve(null)
    const poll = this.poll(target)
    if (poll.pending) return poll.pending
    if (this.needsSignIn(id)) {
      this.schedule(poll, this.interval(poll))
      return Promise.resolve(this.snapshot(id))
    }
    if (
      (!o.manual && this.waiting(poll)) ||
      (poll.lastRead !== undefined && this.now() - poll.lastRead < (o.maxAgeMs ?? 0))
    )
      return Promise.resolve(this.snapshot(id))
    clearTimeout(poll.timer)
    const trippedAtStart = this.tripped
    const readingBefore = this.readings.get(id)
    const controller = new AbortController()
    const read =
      target.vendor === 'claude'
        ? this.d.readClaude(target, controller.signal)
        : this.d.readCodex(target, controller.signal)
    this.reads.set(poll, { controller, read })
    const pending = (async (): Promise<LimitSnapshot | null> => {
      let result: UsageResult
      try {
        result = await read
      } catch (error) {
        if (error instanceof ProcessGroupTerminationError) {
          this.terminationFailures.set(id, error)
          result = usageFailure('terminationFailed')
        } else result = usageFailure('error')
      }
      if (this.polls.get(id) !== poll) return this.snapshot(id)
      if (target.vendor === 'claude' && this.tripped && !trippedAtStart) {
        poll.nextAt = this.now() + TRIPPED_POLL_MS
        if (this.readings.has(id)) this.emit()
        return this.snapshot(id)
      }
      if (result.ok) this.failures.delete(id)
      else this.failures.set(id, result.kind)
      poll.lastRead = this.now()
      poll.failureCount = result.ok ? 0 : poll.failureCount + 1
      if (result.ok) {
        if (target.vendor === 'claude') this.untrip()
        // A window written during the read is newer than the read. Rows are compared by
        // reference: setReading, markStale and withModelRow keep the rows they do not replace.
        const current = this.readings.get(id)
        const freshWindows: ReadingWindows = {}
        let keptWindow = false
        for (const w of LIMIT_WINDOWS) {
          const changed = (current?.[w] ?? null) !== (readingBefore?.[w] ?? null)
          freshWindows[w] = changed ? (current?.[w] ?? null) : result[w]
          keptWindow ||= changed
        }
        const writtenRows = (current?.weeklyModels ?? []).filter(
          (row) => !readingBefore?.weeklyModels?.includes(row)
        )
        freshWindows.weeklyModels = writtenRows.reduce(withModelRow, result.weeklyModels)
        keptWindow ||= writtenRows.length > 0
        const source = keptWindow
          ? 'live-event'
          : target.vendor === 'claude'
            ? 'oauth-usage'
            : 'codex-app-server'
        this.setReading(id, source, freshWindows)
      } else if (result.kind === 'refused') {
        this.markStale(id)
        for (const [key, time] of this.refusals)
          if (this.now() - time >= REFUSAL_WINDOW_MS) this.refusals.delete(key)
        this.refusals.set(id, this.now())
        if (result.clientNotAllowed || this.refusals.size >= 2) this.trip()
      } else if (readingBefore && this.readings.get(id) === readingBefore) this.markStale(id)
      poll.unslowedDelay = nextReadDelayMs({
        result,
        failures: poll.failureCount,
        intervalMs: this.interval(poll)
      })
      poll.nextAt =
        this.now() +
        (this.slowed(poll) ? Math.max(poll.unslowedDelay, TRIPPED_POLL_MS) : poll.unslowedDelay)
      this.emit()
      return this.snapshot(id)
    })()
    poll.pending = pending.finally(() => {
      this.reads.delete(poll)
      poll.pending = undefined
      if (this.polls.get(id) === poll) this.schedule(poll, poll.nextAt - this.now())
    })
    return poll.pending
  }

  observeLiveEvent(id: string, meta: unknown): void {
    if (this.phase === 'stopped') return
    const event = parseClaudeRateLimit(meta)
    if (!event) return
    this.live.set(id, event)
    const family = event.status === 'rejected' ? event.model?.family : null
    const windows: ReadingWindows = family
      ? {
          ...event.windows,
          weeklyModels: withModelRow(this.readings.get(id)?.weeklyModels, {
            family,
            usedPct: 100,
            resetsAt: event.resetsAt
          })
        }
      : event.windows
    if (Object.keys(windows).length > 0) {
      this.setReading(id, 'live-event', windows)
      this.emit()
    }
    if (event.status === 'allowed_warning') void this.refresh(id, { maxAgeMs: 120_000 })
  }

  // A family hit holds and fills only that family's weekly window; with neither a family nor a
  // window the whole account is held and no window is written.
  markExhausted(
    id: string,
    resetsAt: string | null,
    { window: hitWindow, family }: { window?: LimitHit['window']; family?: ModelFamily | null } = {}
  ): void {
    const until = Date.parse(resetsAt ?? '') || this.now() + UNKNOWN_RESET_MS
    if (family) {
      const holds = this.familyExhausted.get(id) ?? new Map<ModelFamily, number>()
      this.familyExhausted.set(id, holds.set(family, until))
    } else this.exhausted.set(id, until)
    const grok = this.d.store
      .get()
      .aiAccounts.some((account) => account.id === id && account.vendor === 'grok')
    if (!grok && !this.target(id)) return
    const window = { usedPct: 100, resetsAt: new Date(until).toISOString() }
    // Grok has no windows of its own; its five-hour one is where the account shows as reached.
    if (grok) this.setReading(id, 'live-event', { fiveHour: window })
    else if (family)
      this.setReading(id, 'live-event', {
        weeklyModels: withModelRow(this.readings.get(id)?.weeklyModels, { family, ...window })
      })
    else if (hitWindow) this.setReading(id, 'live-event', { [hitWindow]: window })
    else this.notifyExhausted(id, null)
    if (grok && this.phase !== 'stopped') this.clearGrokAt(id, until)
    this.emit()
  }

  // A restart keeps the reached state until the reset recorded on the account's paused sessions.
  private restoreReached(id: string): void {
    const hits = this.d.store
      .get()
      .sessions.flatMap(({ limitHit }) =>
        limitHit?.limitId === id && Date.parse(limitHit.resetsAt) > this.now() ? [limitHit] : []
      )
      .sort((a, b) => Date.parse(a.resetsAt) - Date.parse(b.resetsAt))
    for (const hit of hits) this.markExhausted(id, hit.resetsAt, hit)
  }

  private markStale(id: string): void {
    const reading = this.readings.get(id)
    if (reading) this.readings.set(id, { ...reading, stale: true })
  }

  // Grok has no poll to refresh the reading, so the reached state ends on its own at the reset.
  private clearGrokAt(id: string, until: number): void {
    clearTimeout(this.grokResets.get(id))
    this.grokResets.set(
      id,
      setTimeout(
        () => {
          if (until > this.now()) return this.clearGrokAt(id, until)
          this.grokResets.delete(id)
          if (this.readings.delete(id)) this.emit()
        },
        Math.min(until - this.now(), MAX_TIMER_MS)
      )
    )
  }

  // Without a family only a hold on the whole account counts; with one, that family's hold too.
  exhaustedUntil(id: string, family: ModelFamily | null = null): number | null {
    const account = this.exhausted.get(id) ?? 0
    const model = (family && this.familyExhausted.get(id)?.get(family)) || 0
    const until = Math.max(account, model)
    return until > this.now() ? until : null
  }

  setRunning(id: string, running: boolean): void {
    if (this.phase === 'stopped') return
    const target = this.target(id)
    if (!target) return
    const poll = this.poll(target)
    if (poll.running === running) return
    poll.running = running
    if (target.vendor === 'codex' && !poll.pending && poll.lastRead !== undefined) {
      if (poll.failureCount === 0) {
        poll.nextAt = poll.lastRead + this.interval(poll)
        this.emit()
      }
      this.schedule(poll, poll.nextAt - this.now())
    }
  }

  private needsSignIn(id: string): boolean {
    return this.d.needsSignIn?.(id) ?? false
  }

  private target(id: string): LimitTarget | undefined {
    return limitTargets(this.d.store.get()).find((t) => t.id === id)
  }

  private setReading(id: string, source: LimitSnapshot['source'], windows: ReadingWindows): void {
    const previous = this.readings.get(id)
    this.readings.set(id, {
      accountId: id,
      fiveHour: previous?.fiveHour ?? null,
      weekly: previous?.weekly ?? null,
      weeklyModels: previous?.weeklyModels,
      ...windows,
      fetchedAt: new Date(this.now()).toISOString(),
      source,
      stale: false
    })
    const full = (window: LimitWindow | null | undefined): boolean =>
      window?.usedPct === 100 &&
      (window.resetsAt === null || Date.parse(window.resetsAt) > this.now())
    if (LIMIT_WINDOWS.some((window) => full(windows[window]))) this.notifyExhausted(id, null)
    else
      for (const row of windows.weeklyModels ?? [])
        if (full(row)) this.notifyExhausted(id, row.family)
  }

  private notifyExhausted(id: string, family: ModelFamily | null): void {
    for (const handler of this.exhaustedHandlers) handler(id, family)
  }

  private setWindowStart(id: string, status: WindowStartStatus | undefined): void {
    if (status) this.windowStarts.set(id, status)
    else this.windowStarts.delete(id)
    this.emit()
  }

  private poll(target: LimitTarget): Poll {
    let poll = this.polls.get(target.id)
    if (!poll) {
      poll = {
        target,
        nextAt: this.tripped && target.vendor === 'claude' ? this.now() + TRIPPED_POLL_MS : 0,
        unslowedDelay: 0,
        failureCount: 0,
        running: false
      }
      this.polls.set(target.id, poll)
    }
    return poll
  }
  private waiting(poll: Poll): boolean {
    return (poll.failureCount > 0 || this.slowed(poll)) && poll.nextAt > this.now()
  }
  private slowed(poll: Poll): boolean {
    return this.tripped && poll.target.vendor === 'claude'
  }
  private claudePolls(): Poll[] {
    return [...this.polls.values()].filter((poll) => poll.target.vendor === 'claude')
  }
  // A refusal naming the client, or two within a window, slows every Claude account to hourly reads.
  private trip(): void {
    this.tripped = true
    for (const poll of this.claudePolls()) {
      if (!poll.pending) {
        poll.nextAt = Math.max(poll.nextAt, this.now() + TRIPPED_POLL_MS)
        this.schedule(poll, poll.nextAt - this.now())
      }
      this.markStale(poll.target.id)
    }
  }
  private untrip(): void {
    if (!this.tripped) return
    this.tripped = false
    let index = 0
    for (const poll of this.claudePolls()) {
      if (poll.pending) continue
      const due = poll.lastRead === undefined ? 0 : poll.lastRead + poll.unslowedDelay
      poll.nextAt = Math.max(due, this.now() + index++ * STAGGER_MS)
      this.schedule(poll, poll.nextAt - this.now())
    }
  }
  private unreadReading(poll: Poll): LimitSnapshot {
    return {
      accountId: poll.target.id,
      fiveHour: null,
      weekly: null,
      fetchedAt: new Date(poll.lastRead ?? this.now()).toISOString(),
      source: poll.target.vendor === 'claude' ? 'oauth-usage' : 'codex-app-server',
      stale: false
    }
  }
  private view(reading: LimitSnapshot): LimitSnapshot {
    const id = reading.accountId
    const poll = this.polls.get(id)
    const due = poll && !this.terminationFailures.has(id) && poll.nextAt > 0
    return {
      ...reading,
      windowStart: this.windowStarts.get(id),
      readFailure: this.failures.get(id),
      nextReadAt: due ? new Date(poll.nextAt).toISOString() : undefined
    }
  }
  private interval(poll: Poll): number {
    return poll.target.vendor === 'codex' && poll.running
      ? CODEX_ACTIVE_POLL_MS
      : USAGE_READ_INTERVAL_MS
  }
  private schedule(poll: Poll, delay: number): void {
    clearTimeout(poll.timer)
    if (this.phase !== 'polling' || this.terminationFailures.has(poll.target.id)) return
    poll.timer = setTimeout(
      () => {
        if (this.waiting(poll)) this.schedule(poll, poll.nextAt - this.now())
        else void this.refresh(poll.target.id)
      },
      Math.max(0, delay)
    )
  }
  private emit(): void {
    this.d.emit({ type: 'limits', snapshots: this.all() })
    for (const handler of this.updateHandlers) handler()
  }
}
