import { useState } from 'react'
import { frozenIn } from '../../../shared/account-freeze'
import { hasWorkRunning } from '../../../shared/sessions'
import { RESUME_MODE, type AiAccount, type Session, type Space } from '../../../shared/types'
import { agentName, resetTime } from '../format'
import { useNow, usePopover } from '../hooks'
import {
  accountLimitReset,
  accountsProject,
  alternateAccounts,
  limitReached,
  nearLimit,
  ownWindows,
  ringPercent,
  sessionLimitId,
  tightestPercent
} from '../limits'
import { openSettings, switchAccount, useMoly } from '../store'
import { t } from '../strings/t'
import { AgentLogo } from './AgentLogo'
import { SwitchQuestion } from './SwitchQuestion'
import { UsageRing } from './UsageRing'

export function AccountsLink({
  session,
  space,
  className = ''
}: {
  session: Session
  space: Space
  className?: string
}): React.JSX.Element | null {
  const state = useMoly((store) => store.state)
  const limits = useMoly((store) => store.limits)
  const snapshot = limits.find((item) => item.accountId === sessionLimitId(session))
  if (
    !state ||
    alternateAccounts(state, space, session).length ||
    !(session.limitHit || nearLimit(snapshot, state.settings.switching.thresholdPct))
  )
    return null
  return <AddAccountLink session={session} space={space} className={className} />
}

export function AddAccountLink({
  session,
  space,
  className = ''
}: {
  session: Session
  space: Space
  className?: string
}): React.JSX.Element | null {
  const state = useMoly((store) => store.state)
  if (!state) return null
  const project = accountsProject(state, session)
  const text = t(project ? 'limits.addToProject' : 'limits.addToSpace', {
    vendor: agentName(session.agent)
  })
  return (
    <button
      type="button"
      className={`link text-left ${className}`}
      title={text}
      onClick={() =>
        project
          ? openSettings('general', null, project.id)
          : openSettings('general', space.id, null, 'identity')
      }
    >
      {text}
    </button>
  )
}

export function SwitchTargets({
  session,
  space,
  onSwitched,
  onClose,
  onAsk,
  itemRole
}: {
  session: Session
  space: Space
  onSwitched?: (label: string) => void
  onClose: () => void
  onAsk: (account: AiAccount) => void
  itemRole?: 'menuitem'
}): React.JSX.Element {
  const state = useMoly((store) => store.state)
  const snapshots = useMoly((store) => store.limits)
  const now = useNow().getTime()
  const accounts = state ? alternateAccounts(state, space, session) : []
  if (accounts.length === 0)
    return (
      <div className="space-y-1 px-2 py-2 text-muted">
        <p>{t('limits.noAlternate', { vendor: agentName(session.agent) })}</p>
        <AddAccountLink session={session} space={space} />
      </div>
    )
  return (
    <div className="pt-1">
      <p className="px-2 pt-1.5 pb-1 text-[11px] font-semibold text-muted">
        {t('limits.switchTo')}
      </p>
      {accounts.map((account) => {
        const snapshot = snapshots.find((item) => item.accountId === account.id)
        const own = ownWindows(snapshot, session.agent)
        const exhausted = limitReached(own)
        const frozen = frozenIn(account, space.id, now)
        const reset = accountLimitReset(own, new Date())
        const percent = tightestPercent(
          session.agent,
          snapshot?.fiveHour?.usedPct,
          snapshot?.weekly?.usedPct
        )
        return (
          <button
            key={account.id}
            type="button"
            role={itemRole}
            title={account.email ?? undefined}
            className="menu-item min-h-9 gap-2.5 disabled:opacity-55 disabled:hover:bg-transparent"
            disabled={exhausted || frozen}
            onClick={() => {
              onClose()
              if (hasWorkRunning(session)) onAsk(account)
              else switchAccount(session, account, false, onSwitched)
            }}
          >
            <UsageRing
              vendor={session.agent}
              fiveHour={ringPercent(snapshot?.fiveHour?.usedPct)}
              weekly={snapshot?.weekly?.usedPct}
            >
              <AgentLogo agent={session.agent} title={null} />
            </UsageRing>
            <span className="min-w-0 flex-1">
              <b className="block truncate font-medium">
                {account.label}
                {RESUME_MODE[session.agent] === 'handoff' && ` ${t('limits.summary')}`}
              </b>
              <small
                className={`block truncate text-[11px] ${exhausted && !frozen ? 'text-st-error' : 'text-muted'}`}
              >
                {frozen
                  ? t('limits.freeze.frozen')
                  : exhausted
                    ? reset
                      ? t('limits.reachedReset', { time: resetTime(reset) })
                      : t('limits.reached')
                    : account.email}
              </small>
            </span>
            <span className="num text-[11px] text-fg-2">
              {percent === undefined ? t('limits.noPercent') : t('header.percent', { percent })}
            </span>
          </button>
        )
      })}
    </div>
  )
}

export function SwitchAccountMenu({
  session,
  space,
  className,
  children
}: {
  session: Session
  space: Space
  className: string
  children: React.ReactNode
}): React.JSX.Element {
  const state = useMoly((store) => store.state)
  const { open, setOpen, ref } = usePopover<HTMLDivElement>()
  const [asking, setAsking] = useState<AiAccount | null>(null)
  const hasAlternate = state ? alternateAccounts(state, space, session).length > 0 : false
  return (
    <div ref={ref} className="relative inline-block min-w-0">
      <button
        type="button"
        className={className}
        disabled={!hasAlternate}
        aria-haspopup="menu"
        aria-expanded={open}
        title={
          hasAlternate
            ? t('limits.switch')
            : t('limits.noAlternate', { vendor: agentName(session.agent) })
        }
        onClick={() => setOpen(!open)}
      >
        {children}
      </button>
      {open && (
        <div role="menu" className="pop top-full left-0 z-10 mt-1 min-w-72">
          <SwitchTargets
            session={session}
            space={space}
            itemRole="menuitem"
            onAsk={setAsking}
            onClose={() => setOpen(false)}
          />
        </div>
      )}
      {asking && (
        <SwitchQuestion
          label={asking.label}
          onSwitch={() => switchAccount(session, asking, true)}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  )
}
