import { byId } from '../../shared/by-id'
import { messageOf } from '../../shared/errors'
import { defaultLimitId, type AgentKind, type Session, type TurnEnd } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import type { SessionManager } from '../agents/session-manager'
import type { LimitService } from '../limits/limit-service'
import { classifyTurnError, type TurnErrorKind } from '../limits/live-event'
import { accountLabel, decideSwitch, sessionSwitchInput } from '../limits/switch-policy'
import type { StateStore } from '../store'
import type { AccountService } from './account-service'
import { accountKey } from './account-guard'
import { decideSignInRecovery, type SignInRecovery, type SignInRenewal } from './sign-in-recovery'

function limitIdOf(accountId: string | null, agent: AgentKind): string {
  return accountId ?? defaultLimitId(agent)
}

export class SignInRecoveryController {
  // Sessions whose failed prompt Moly sent again. Another sign-in failure skips renewal, and a
  // health check no longer resends it: a login the check reads as fine while the service refuses
  // it would otherwise be resent on every check. Any turn that does not fail on sign-in ends it.
  private readonly resent = new Set<string>()
  // One renewal per account at a time, shared by every session waiting on that account.
  private readonly renewing = new Map<string, Promise<SignInRenewal>>()
  // Accounts a health check called signed in while a renewal proved otherwise. Health checks keep
  // them marked (refuses) until a sign-in in Moly or a working renewal, so a refused login is not
  // retried on every check.
  private readonly refused = new Set<string>()

  constructor(
    private readonly d: {
      store: StateStore
      sessions: Pick<
        SessionManager,
        | 'withAccountGuard'
        | 'resendAfterSignIn'
        | 'switchAccount'
        | 'notice'
        | 'onRemoved'
        | 'quitSignal'
      >
      accounts: Pick<AccountService, 'needsSignIn' | 'markNeedsSignIn'>
      limits: Pick<LimitService, 'snapshot' | 'exhaustedUntil'>
      // Renews the login and checks whether the service still refuses it.
      renew: (configDir: string | null, signal: AbortSignal) => Promise<boolean>
    }
  ) {
    d.sessions.onRemoved((ids) => {
      for (const id of ids) this.resent.delete(id)
    })
  }

  // Recovery runs after the handler returns: it renews, resends or switches through steps that
  // queue behind the turn end calling it, so awaiting them here deadlocks.
  onTurnEnd(e: TurnEnd): void {
    const session = byId(this.d.store.get().sessions, e.sessionId, 'session')
    if (session.signInWait === null) {
      this.resent.delete(session.id)
      return
    }
    const failure = classifyTurnError(session.agent, e.error)
    void this.recover(session.id, failure).catch((error: unknown) => this.report(session.id, error))
  }

  // A sign-in finished in Moly resends at once. A health check can read a refused login as fine,
  // so after one the prompt goes again only once a renewal proves the login works.
  signedInAgain(accountId: string, source: 'check' | 'signIn'): void {
    if (source === 'check' && this.refused.has(accountId)) return
    if (source === 'signIn') this.refused.delete(accountId)
    const waiting = this.d.store
      .get()
      .sessions.filter(
        (session) =>
          this.waiting(session.id) !== null &&
          limitIdOf(session.signInWait?.accountId ?? null, session.agent) === accountId &&
          (source === 'signIn' || !this.resent.has(session.id))
      )
    const first = waiting[0]
    if (first === undefined) return
    const renewal = source === 'signIn' ? Promise.resolve('renewed' as const) : this.renew(first)
    void renewal
      .then((result) => {
        if (result !== 'renewed') {
          return this.d.accounts.markNeedsSignIn(accountId)
        }
        for (const session of waiting)
          void this.resend(session.id).catch((error: unknown) => this.report(session.id, error))
      })
      .catch((error: unknown) => this.report(first.id, error))
  }

  refuses(accountId: string): boolean {
    return this.refused.has(accountId)
  }

  private async recover(sessionId: string, failure: TurnErrorKind): Promise<void> {
    const resent = this.resent.has(sessionId)
    let session = this.waiting(sessionId)
    if (!session) return
    if (resent && failure === 'auth') this.refused.add(limitIdOf(session.accountId, session.agent))
    let next = this.decide(session, failure, 'notTried', resent)
    if (next.kind === 'renew') {
      const renewal = await this.renew(session)
      session = this.waiting(sessionId)
      if (!session) return
      next = this.decide(session, failure, renewal, resent)
    }
    switch (next.kind) {
      case 'none':
      case 'renew':
        return
      case 'resend':
        return this.resend(sessionId)
      case 'switch':
        return this.switchAway(session, next.toAccountId)
      case 'ask':
        return this.ask(session)
    }
  }

  private decide(
    session: Session,
    failure: TurnErrorKind,
    renewal: SignInRenewal,
    resent: boolean
  ): SignInRecovery {
    const state = this.d.store.get()
    const input = sessionSwitchInput(state, this.d.limits, Date.now, session, 'exhausted', (id) =>
      this.d.accounts.needsSignIn(id)
    )
    const target = decideSwitch(input)
    return decideSignInRecovery({
      agent: session.agent,
      failure,
      renewal,
      resent,
      switchTarget: target.kind === 'switch' ? target.toAccountId : null,
      autoSwitch: state.settings.switching.autoSwitchSameVendor
    })
  }

  private renew(session: Session): Promise<SignInRenewal> {
    const key = accountKey(session)
    const running = this.renewing.get(key)
    if (running) return running
    const renewal = this.runRenewal(session).finally(() => this.renewing.delete(key))
    this.renewing.set(key, renewal)
    return renewal
  }

  private async runRenewal(session: Session): Promise<SignInRenewal> {
    const account =
      session.accountId === null
        ? null
        : this.d.store.get().aiAccounts.find(({ id }) => id === session.accountId)
    if (account === undefined) return 'failed'
    try {
      const works = await this.d.sessions.withAccountGuard(accountKey(session), () =>
        this.d.renew(account?.configDir ?? null, this.d.sessions.quitSignal)
      )
      if (!works) {
        this.refused.add(limitIdOf(session.accountId, session.agent))
        return 'failed'
      }
      this.refused.delete(limitIdOf(session.accountId, session.agent))
      return 'renewed'
    } catch (error) {
      console.warn(`Renewing a Claude sign-in after a failed turn failed: ${messageOf(error)}`)
      return 'failed'
    }
  }

  // Restarts the agent process, so it reads the renewed login rather than the one it holds.
  private resend(sessionId: string): Promise<void> {
    this.resent.add(sessionId)
    return this.d.sessions.resendAfterSignIn(sessionId, { restart: true })
  }

  private async switchAway(session: Session, to: string): Promise<void> {
    const from = limitIdOf(session.accountId, session.agent)
    this.d.accounts.markNeedsSignIn(from)
    const state = this.d.store.get()
    try {
      const result = await this.d.sessions.switchAccount(session.id, to, {
        thenContinue: true,
        from: session.accountId,
        notice: {
          text: t('limitPause.signInSwitched', {
            from: accountLabel(state, from),
            to: accountLabel(state, to)
          }),
          signInAccountId: from
        }
      })
      // The prompt now runs on another account, which gets its own renewal if it fails there.
      if (result.mode !== 'stale') this.resent.delete(session.id)
    } catch (error) {
      console.warn(`Moving a session off an account that needs sign-in failed: ${messageOf(error)}`)
      const current = this.waiting(session.id)
      if (current) this.ask(current)
    }
  }

  private ask(session: Session): void {
    const from = limitIdOf(session.accountId, session.agent)
    this.d.accounts.markNeedsSignIn(from)
    this.d.sessions.notice(
      session.id,
      t('limitPause.signInWaiting', { label: accountLabel(this.d.store.get(), from) }),
      from
    )
  }

  private waiting(sessionId: string): Session | null {
    if (this.d.sessions.quitSignal.aborted) return null
    const session = this.d.store.get().sessions.find(({ id }) => id === sessionId)
    return session && session.signInWait !== null && !session.removing ? session : null
  }

  private report(sessionId: string, error: unknown): void {
    if (this.d.sessions.quitSignal.aborted) return
    if (!this.d.store.get().sessions.some(({ id }) => id === sessionId)) return
    this.d.sessions.notice(sessionId, t('errors.turnEndFailed', { message: messageOf(error) }))
  }
}
