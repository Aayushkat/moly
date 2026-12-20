import { remainingPct } from '../../shared/start-accounts'
import {
  defaultLimitId,
  LIMIT_WINDOWS,
  type ContinueReason,
  type LimitHit,
  type LimitSnapshot,
  type LimitWindow,
  type Session,
  type TurnEnd
} from '../../shared/types'
import { clockTime, limitHitWindow } from '../../renderer/src/format'
import { t } from '../../renderer/src/strings/t'
import { CONTINUE_PROMPT, type SessionManager } from '../agents/session-manager'
import { withStoppedWork } from '../accounts/switch-account'
import { signInText } from '../accounts/sign-in'
import { byId } from '../../shared/by-id'
import { sessionModelFamily, type ModelFamily } from '../../shared/model-family'
import type { Notifier } from '../notifier'
import type { StateStore } from '../store'
import { type LimitService, UNKNOWN_RESET_MS } from './limit-service'
import { classifyTurnError, type LiveRateLimit } from './live-event'

export const PAUSE_TICK_MS = 60_000
export const STILL_EXHAUSTED_RETRY_MS = 900_000

// What a turn's limit hit used up, most certain first. With nothing known the whole account is held.
export function exhaustedWindow(
  live: LiveRateLimit | null,
  snapshot: LimitSnapshot | null,
  now: number,
  sessionFamily: ModelFamily | null = null
): ExhaustedHit {
  const hit = hitOf(live, snapshot, sessionFamily)
  return {
    ...hit,
    resetsAt: hit.resetsAt !== null && Date.parse(hit.resetsAt) > now ? hit.resetsAt : null
  }
}

type ExhaustedHit = {
  window: LimitHit['window']
  family: ModelFamily | null
  resetsAt: string | null
}

function hitOf(
  live: LiveRateLimit | null,
  snapshot: LimitSnapshot | null,
  sessionFamily: ModelFamily | null
): ExhaustedHit {
  const full = (w: LimitWindow | null | undefined): boolean => (w?.usedPct ?? 0) >= 100
  // A model limit that names no family is the session model's.
  const liveFamily = live?.model ? (live.model.family ?? sessionFamily) : null
  if (live?.status === 'rejected' && liveFamily)
    return { window: null, family: liveFamily, resetsAt: live.resetsAt }
  if (live?.status === 'rejected' && live.window)
    return { window: live.window, family: null, resetsAt: live.resetsAt }
  const window = LIMIT_WINDOWS.find((w) => full(snapshot?.[w]))
  if (window) return { window, family: null, resetsAt: snapshot?.[window]?.resetsAt ?? null }
  const rows = snapshot?.weeklyModels?.filter(full) ?? []
  const row = sessionFamily
    ? rows.find(({ family }) => family === sessionFamily)
    : rows.length === 1
      ? rows[0]
      : undefined
  if (row) return { window: null, family: row.family, resetsAt: row.resetsAt }
  // A model warning's window and reset belong to that model, not to the account.
  const warned = live?.model ? null : live
  if (warned?.window) return { window: warned.window, family: null, resetsAt: warned.resetsAt }
  // Neither account reading is full here, so with both fresh the account still has room and the
  // hit is the session model's.
  if (sessionFamily && snapshot?.fiveHour && snapshot.weekly && !snapshot.stale)
    return {
      window: null,
      family: sessionFamily,
      resetsAt: live && liveFamily === sessionFamily ? live.resetsAt : null
    }
  return { window: null, family: null, resetsAt: warned?.resetsAt ?? null }
}

export class LimitPause {
  private readonly now: () => number

  constructor(
    private readonly d: {
      store: StateStore
      sessions: SessionManager
      limits: LimitService
      notifier: Notifier
      now?: () => number
      resumeElsewhere?: (sessionId: string) => boolean
    }
  ) {
    this.now = d.now ?? Date.now
  }

  async onTurnEnd(e: TurnEnd): Promise<void> {
    const session = byId(this.d.store.get().sessions, e.sessionId, 'session')
    const kind = classifyTurnError(session.agent, e.error)
    if (kind === 'auth') {
      // A held prompt gets its notice from sign-in recovery.
      if (session.signInWait === null)
        this.d.sessions.notice(session.id, signInText(this.d.store.get(), session))
      return
    }
    if (kind !== 'exhausted' || session.limitHit) return
    const limitId = session.accountId ?? defaultLimitId(session.agent)
    const live = this.d.limits.lastLive(limitId)
    const snapshot = this.d.limits.snapshot(limitId)
    const {
      window,
      family,
      resetsAt: knownReset
    } = exhaustedWindow(live, snapshot, this.now(), sessionModelFamily(session))
    this.d.limits.markExhausted(limitId, knownReset, { window, family })
    const resetsAt = new Date(
      this.d.limits.exhaustedUntil(limitId, family) ?? this.now() + UNKNOWN_RESET_MS
    ).toISOString()
    this.d.store.update((draft) => {
      const current = byId(draft.sessions, session.id, 'session')
      current.limitHit = {
        limitId,
        window,
        at: new Date(this.now()).toISOString(),
        ...(family ? { family } : {}),
        resetsAt,
        estimated: knownReset === null,
        kind,
        error: t('limitPause.exhausted'),
        ...(e.stoppedWork !== undefined ? { stoppedWork: e.stoppedWork } : {})
      }
      current.pausedUntil = resetsAt
    })
    const time = clockTime(resetsAt)
    this.notify(
      session,
      t(
        this.d.store.get().settings.switching.autoContinueAtReset
          ? 'limitPause.hitContinue'
          : 'limitPause.hitReset',
        {
          agent: t(`vendor.${session.agent}`),
          window: limitHitWindow({ window, family }),
          time
        }
      )
    )
  }

  recheck(): void {
    for (const s of this.d.store.get().sessions)
      if (s.pausedUntil !== null && !s.removing && !s.archivedAt) this.d.resumeElsewhere?.(s.id)
  }

  async tick(): Promise<void> {
    this.recheck()
    await Promise.all(
      this.d.store
        .get()
        .sessions.filter((s) => this.due(s))
        .map((s) => this.reset(s.id))
    )
  }

  private due(s: Session): boolean {
    if (s.removing || s.archivedAt) return false
    return (
      s.pausedUntil !== null &&
      Date.parse(s.pausedUntil) <= this.now() &&
      this.d.store.get().settings.switching.autoContinueAtReset &&
      !this.d.sessions.quitSignal.aborted
    )
  }

  private async reset(sessionId: string): Promise<void> {
    const resumed = await this.d.sessions.transition(sessionId, async () => {
      const before = byId(this.d.store.get().sessions, sessionId, 'session')
      if (!this.due(before)) return false
      // Only starts the switch: it queues behind this step, so awaiting it here deadlocks.
      if (this.d.resumeElsewhere?.(sessionId)) return false
      const limitId = before.limitHit?.limitId ?? before.accountId ?? defaultLimitId(before.agent)
      const snapshot = await this.d.limits.refresh(limitId)
      const current = byId(this.d.store.get().sessions, sessionId, 'session')
      if (current.pausedUntil !== before.pausedUntil || !this.due(current)) return false
      const family = before.limitHit?.family ?? null
      if (
        this.d.limits.exhaustedUntil(limitId, family) !== null ||
        remainingPct(snapshot, this.now(), family) === 0
      ) {
        this.d.store.update((draft) => {
          const session = byId(draft.sessions, sessionId, 'session')
          session.pausedUntil = new Date(this.now() + STILL_EXHAUSTED_RETRY_MS).toISOString()
          if (session.limitHit) {
            session.limitHit.resetsAt = session.pausedUntil
            session.limitHit.estimated = true
          }
        })
        return false
      }
      const stoppedWork = current.limitHit?.stoppedWork
      this.clear(sessionId)
      return { stoppedWork }
    })
    if (!resumed) return
    await this.continue(sessionId, resumed.stoppedWork, 'limit')
    this.d.sessions.notice(sessionId, t('limitPause.resetNotice'))
    const session = byId(this.d.store.get().sessions, sessionId, 'session')
    this.notify(session, t('limitPause.resumed', { agent: t(`vendor.${session.agent}`) }))
  }

  async resumeNow(sessionId: string): Promise<void> {
    const resumed = await this.d.sessions.transition(sessionId, async () => {
      if (this.d.sessions.quitSignal.aborted) throw new Error(t('errors.quitting'))
      const session = byId(this.d.store.get().sessions, sessionId, 'session')
      if (!session.pausedUntil) return false
      const stoppedWork = session.limitHit?.stoppedWork
      this.clear(sessionId)
      return { stoppedWork }
    })
    if (resumed) await this.continue(sessionId, resumed.stoppedWork)
  }

  // Ends a session's wait for a reset without continuing it.
  drop(sessionId: string): void {
    this.clear(sessionId)
  }

  private clear(sessionId: string): void {
    this.d.store.update((draft) => {
      const session = byId(draft.sessions, sessionId, 'session')
      session.pausedUntil = null
      session.limitHit = null
    })
  }
  private async continue(
    sessionId: string,
    stoppedWork: string[] | undefined,
    reason?: ContinueReason
  ): Promise<void> {
    await this.d.sessions.enqueue(sessionId, {
      origin: 'continue',
      reason,
      text: withStoppedWork(stoppedWork ?? [], CONTINUE_PROMPT),
      startsTurn: true
    })
  }
  private notify(session: Session, title: string): void {
    this.d.notifier.notify({
      type: 'limits',
      sessionId: session.id,
      title,
      body: byId(this.d.store.get().tasks, session.taskId, 'task').title
    })
  }
}
