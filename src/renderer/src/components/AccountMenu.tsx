import { useState } from 'react'
import { isLiveSession } from '../../../shared/sessions'
import type {
  AiAccount,
  LimitSnapshot,
  Session,
  Space,
  SpaceSwitchOffer
} from '../../../shared/types'
import { agentName } from '../format'
import { handOff, run, useMoly } from '../store'
import { plural, t } from '../strings/t'
import { AccountUsageCard } from './AccountUsageCard'
import { SwitchTargets } from './AccountSwitch'
import { AgentLogo } from './AgentLogo'
import { HandoffControl } from './HandoffControl'
import { SwitchingToggle } from './SwitchingToggle'

export function AccountMenu({
  session,
  space,
  name,
  email,
  snapshot,
  onSwitched,
  onAsk,
  onClose
}: {
  session: Session
  space: Space | undefined
  name: string
  email: string | undefined
  snapshot: LimitSnapshot | undefined
  onSwitched: (label: string) => void
  onClose: () => void
  onAsk: (account: AiAccount) => void
}): React.JSX.Element {
  const offer = useMoly((store) => store.spaceSwitchOffers[session.id])
  if (offer && isLiveSession(session) && session.accountId === offer.toAccountId)
    return <PeerSessionsPrompt session={session} offer={offer} onClose={onClose} />
  const canAct = space && !session.removing && !session.supersededBy
  const canSwitch = canAct && session.agent !== 'grok'
  return (
    <>
      <div className="space-y-2 border-b border-line px-2 pt-2 pb-3">
        <div className="flex items-center gap-2.5">
          <AgentLogo agent={session.agent} title={null} />
          <div className="min-w-0">
            <b className="block truncate font-medium text-fg">{name}</b>
            {email && <small className="block truncate text-[11px] text-muted">{email}</small>}
          </div>
        </div>
        <AccountUsageCard vendor={session.agent} snapshot={snapshot} />
      </div>
      {canSwitch && (
        <SwitchTargets
          session={session}
          space={space}
          onSwitched={onSwitched}
          onClose={onClose}
          onAsk={onAsk}
        />
      )}
      {canAct && (
        <div className="mt-1 border-t border-line pt-1">
          {canSwitch && <SwitchingToggle variant="menu" field="autoSwitchSameVendor" />}
          <HandoffControl
            session={session}
            className="menu-item"
            onPick={(vendor) => {
              onClose()
              run(handOff(session, vendor), session.id)
            }}
          />
        </div>
      )}
    </>
  )
}

function PeerSessionsPrompt({
  session,
  offer,
  onClose
}: {
  session: Session
  offer: SpaceSwitchOffer
  onClose: () => void
}): React.JSX.Element {
  const from = useMoly(
    (store) => store.state?.aiAccounts.find(({ id }) => id === offer.fromAccountId)?.label
  )
  const [busy, setBusy] = useState(false)
  const answer = (move: boolean): void => {
    setBusy(true)
    run(
      window.moly
        .answerSpaceSwitchOffer(session.id, offer.id, move)
        .then(onClose)
        .finally(() => setBusy(false)),
      session.id
    )
  }
  return (
    <div className="space-y-2.5 px-2 py-2 text-[13px]">
      <p className="text-fg-2">
        {plural('switching.otherSessions', offer.sessionIds.length, {
          account: from ?? t('switching.defaultLogin', { vendor: agentName(session.agent) })
        })}
      </p>
      <div className="flex gap-1.5">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => answer(true)}
        >
          {t('switching.switchThemToo')}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => answer(false)}>
          {t('switching.onlyThisOne')}
        </button>
      </div>
    </div>
  )
}
