import { ChevronDown } from 'lucide-react'
import { useEffect, useState } from 'react'
import { UsageBar } from '../UsageBar'
import {
  type AiAccount,
  type Session,
  type SessionIdentityView,
  type Space
} from '../../../shared/types'
import { agentName } from '../format'
import { usePopover } from '../hooks'
import { accountShortName, hasFiveHourWindow, ringPercent, sessionLimitId } from '../limits'
import { switchAccount, useMoly } from '../store'
import { t } from '../strings/t'
import { AccountMenu } from './AccountMenu'
import { SwitchQuestion } from './SwitchQuestion'
import { AgentLogo } from './AgentLogo'

const NOTICE_MS = 2000

export function SessionAccount({
  session,
  identity,
  space
}: {
  session: Session
  identity: SessionIdentityView | undefined
  space: Space | undefined
}): React.JSX.Element {
  const snapshots = useMoly((store) => store.limits)
  const snapshot = snapshots.find(({ accountId }) => accountId === sessionLimitId(session))
  const windowKey = hasFiveHourWindow(session.agent) ? 'fiveHour' : 'weekly'
  const used = ringPercent(snapshot?.[windowKey]?.usedPct)
  const { open, setOpen, ref } = usePopover<HTMLDivElement>()
  const [asking, setAsking] = useState<AiAccount | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const offerId = useMoly((store) => store.spaceSwitchOffers[session.id]?.id)
  const account = useMoly((store) =>
    store.state?.aiAccounts.find(
      ({ id }) => id === (identity ? identity.ai.accountId : session.accountId)
    )
  )
  // The default login is worded here, so the pill follows the app language after launch.
  const accountName =
    account?.label ??
    (identity?.ai.accountId === null ? t('accounts.defaultLogin') : identity?.ai.label)
  const displayLabel = accountName ?? agentName(session.agent)
  const email = identity?.ai.email ?? undefined
  const ariaName = [displayLabel, email].filter(Boolean).join(' ')
  useEffect(() => {
    if (offerId) setOpen(true)
  }, [offerId, setOpen])
  useEffect(() => {
    if (notice === null) return
    const timer = setTimeout(() => setNotice(null), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice])
  return (
    <div ref={ref} className="give-way-4 relative">
      {/* The name's track may shrink to nothing, so the pill keeps its logo, bar and chevron. */}
      <button
        type="button"
        className="grid h-[26px] max-w-full grid-cols-[auto_minmax(0,max-content)_auto_auto] items-center gap-1.5 rounded-full bg-fill px-2 text-fg-2 hover:bg-fill-2 aria-expanded:bg-fill-2 aria-expanded:text-fg"
        title={
          identity?.acpSessionId ? t('header.acpSession', { id: identity.acpSessionId }) : undefined
        }
        aria-label={ariaName}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <AgentLogo agent={session.agent} title={null} />
        <span className="max-w-40 min-w-0 truncate">
          {accountShortName(accountName, email, displayLabel)}
        </span>
        <UsageBar label={t(`limits.window.${windowKey}`)} percent={used} className="w-9 shrink-0" />
        <ChevronDown className="lucide size-3.5 shrink-0 text-muted" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={ariaName}
          className="pop top-full right-0 mt-1 w-[330px] p-1 text-[13px] leading-[18px] text-fg whitespace-normal"
        >
          <AccountMenu
            session={session}
            space={space}
            name={displayLabel}
            email={email}
            snapshot={snapshot}
            onAsk={setAsking}
            onSwitched={setNotice}
            onClose={() => setOpen(false)}
          />
        </div>
      )}
      {asking && (
        <SwitchQuestion
          label={asking.label}
          onSwitch={() => switchAccount(session, asking, true, setNotice)}
          onClose={() => setAsking(null)}
        />
      )}
      {notice !== null && !open && (
        <p role="status" className="pop top-full right-0 mt-1 px-3 py-1.5 text-xs text-fg">
          {t('switching.switched', { label: notice })}
        </p>
      )}
    </div>
  )
}
