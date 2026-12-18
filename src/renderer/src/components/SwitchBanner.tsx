import { ringPercent } from '../limits'
import { useState } from 'react'
import { hasWorkRunning } from '../../../shared/sessions'
import type { AppState, Session } from '../../../shared/types'
import { agentName } from '../format'
import { clearSwitchOffer, run, useMoly } from '../store'
import { t } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'
import { SwitchQuestion } from './SwitchQuestion'

export function SwitchBanner({
  state,
  session
}: {
  state: AppState
  session: Session
}): React.JSX.Element | null {
  const offer = useMoly((store) => store.switchOffers[session.id])
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  if (!offer) return null
  const target = state.aiAccounts.find(({ id }) => id === offer.toAccountId)
  if (!target) return null
  const from =
    state.aiAccounts.find(({ id }) => id === session.accountId)?.label ??
    t('switching.defaultLogin', { vendor: agentName(session.agent) })
  const perform = (action: () => Promise<unknown>): void => {
    setBusy(true)
    run(
      action()
        .then(() => clearSwitchOffer(session.id))
        .finally(() => setBusy(false)),
      session.id
    )
  }
  const switchTo = (accountId: string, stopWork: boolean): void =>
    perform(() => window.moly.switchAccount(session.id, accountId, stopWork))
  const percent = ringPercent(offer.usedPct) ?? 0
  const [before, after] = t('switching.offer', { from, percent: '\0', to: target.label }).split(
    '\0'
  )
  return (
    <section
      role="status"
      className="card mb-2 flex flex-wrap items-center gap-2.5 px-2.5 py-2 text-xs"
    >
      <p className="flex min-w-60 flex-1 items-center gap-2">
        <StatusGlyph state="paused" />
        <span>
          {before}
          <span className="num">{t('header.percent', { percent })}</span>
          {after}
        </span>
      </p>
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() => (hasWorkRunning(session) ? setAsking(true) : switchTo(target.id, false))}
      >
        {t('switching.switch')}
      </button>
      {asking && (
        <SwitchQuestion
          label={target.label}
          onSwitch={() => switchTo(target.id, true)}
          onClose={() => setAsking(false)}
        />
      )}
      <button
        type="button"
        className="btn btn-ghost"
        disabled={busy}
        onClick={() => perform(() => window.moly.dismissSwitchOffer(session.id))}
      >
        {t('switching.notNow')}
      </button>
    </section>
  )
}
