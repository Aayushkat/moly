import { ArrowRight, LogIn, Plus } from 'lucide-react'
import { useState } from 'react'
import { weekUsage } from '../../../shared/grok-usage'
import {
  AGENT_KINDS,
  LIMIT_WINDOWS,
  type AgentKind,
  type AppState,
  type LimitSnapshot,
  type LimitWindow,
  type UsageFailureKind
} from '../../../shared/types'
import { needsAccountSignIn } from '../account-health'
import { clockTime, resetTime } from '../format'
import { useNow, usePopover } from '../hooks'
import {
  boardAccounts,
  reachedText,
  resetPassed,
  ringPercent,
  tightestWindow,
  windowPace,
  withoutElapsed,
  type BoardAccount
} from '../limits'
import {
  accountLoginBusy,
  loginNoticeKey,
  openSettings,
  run,
  startAccountLogin,
  useMoly
} from '../store'
import { plural, t } from '../strings/t'
import { UsageBar } from '../UsageBar'
import { LoginNotice } from './AccountsPanel'
import { AgentLogo } from './AgentLogo'
import { BoardPage } from './BoardPage'

const COLUMNS = 'grid-cols-[14px_minmax(0,1fr)_210px_210px]'

function isAgentKind(kind: string | null): kind is AgentKind {
  return AGENT_KINDS.some((agent) => agent === kind)
}

export function BoardAccounts({ state }: { state: AppState }): React.JSX.Element {
  const snapshots = useMoly((store) => store.limits)
  const login = useMoly((store) => store.accountLogin)
  const loginKind = useMoly((store) => store.accountLoginKind)
  const busy = accountLoginBusy(login)
  const rows = boardAccounts(state, snapshots)
  return (
    <BoardPage action={<AddAccount busy={busy} />} lead={t('accountsPage.lead')}>
      <div
        className={`grid ${COLUMNS} mb-0.5 gap-x-2.5 border-b border-line pb-1.5 text-[11px] text-muted`}
      >
        <span />
        <span>{t('accountsPage.account')}</span>
        <span>{t('accountsPage.fiveHour')}</span>
        <span>{t('accountsPage.week')}</span>
      </div>
      <ul>
        {rows.map((row) => (
          <AccountRow
            key={row.id}
            row={row}
            state={state}
            busy={busy}
            signsIn={state.aiAccounts.some(({ id }) => id === row.id)}
          />
        ))}
        {login && isAgentKind(loginKind) && (
          <li className={`-mx-2 grid ${COLUMNS} min-h-[46px] items-center gap-x-2.5 px-2`}>
            <AgentLogo agent={loginKind} />
            <span className="truncate font-medium">{t(`accountsPage.vendor.${loginKind}`)}</span>
            <span className="col-span-2">
              <LoginNotice key={loginNoticeKey(login)} login={login} kind={loginKind} />
            </span>
          </li>
        )}
      </ul>
      <p className="mt-3.5 text-xs text-muted">
        {t('accountsPage.settings')}{' '}
        <button
          type="button"
          className="link inline-flex items-center gap-1"
          onClick={() => openSettings('accounts')}
        >
          {t('accountsPage.openSettings')}
          <ArrowRight className="lucide size-3.5" />
        </button>
      </p>
    </BoardPage>
  )
}

function AddAccount({ busy }: { busy: boolean }): React.JSX.Element {
  const { ref, open, setOpen } = usePopover<HTMLDivElement>()
  return (
    <div ref={ref} className="relative ml-auto">
      <button
        type="button"
        className="btn"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen(!open)}
      >
        <Plus />
        {t('accounts.add')}
      </button>
      {open && (
        <div role="menu" className="pop top-full right-0 mt-1 min-w-[180px]">
          {AGENT_KINDS.map((agent) => (
            <button
              key={agent}
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setOpen(false)
                startAccountLogin(agent, {})
              }}
            >
              <AgentLogo agent={agent} decorative />
              {t(`accountsPage.vendor.${agent}`)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function AccountRow({
  row,
  state,
  busy,
  signsIn
}: {
  row: BoardAccount
  state: AppState
  busy: boolean
  signsIn: boolean
}): React.JSX.Element {
  const health = useMoly((store) => store.accountHealth[row.id])
  const now = useNow()
  return (
    <li className={`row -mx-2 grid ${COLUMNS} min-h-[46px] items-center gap-x-2.5 rounded-md px-2`}>
      <AgentLogo agent={row.vendor} />
      <span className="min-w-0">
        <span className="block truncate font-medium">{row.label}</span>
        <span className="block truncate text-[11px] text-muted">
          {row.spaces.length
            ? row.spaces.map(({ name }) => name).join(', ')
            : t('accountsPage.noSpaces')}
          {row.snapshot?.stale && (
            <>
              {' · '}
              <TimedText id="limits.asOf" time={clockTime(row.snapshot.fetchedAt)} />
            </>
          )}
        </span>
      </span>
      {needsAccountSignIn(health) ? (
        <span className="col-span-2 flex items-center gap-2 text-xs">
          <span className="text-st-error">{t('accounts.signedOut')}</span>
          {signsIn && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => startAccountLogin(row.vendor, { accountId: row.id })}
            >
              <LogIn />
              {t('accounts.signInAgain')}
            </button>
          )}
        </span>
      ) : tightestWindow(row.snapshot) ? (
        LIMIT_WINDOWS.map((key) => (
          <Meter key={key} window={key} snapshot={row.snapshot} now={now} />
        ))
      ) : row.vendor === 'grok' ? (
        <span className="col-span-2 text-xs text-muted">
          {plural(
            'accountsPage.grokTurns',
            weekUsage(state.grokUsage, row.id, now.getTime()).turns
          )}
        </span>
      ) : (
        <Unavailable accountId={row.id} />
      )}
    </li>
  )
}

function Unavailable({ accountId }: { accountId: string }): React.JSX.Element {
  const [failure, setFailure] = useState<UsageFailureKind | null>(null)
  return (
    <span className="col-span-2 flex items-center gap-2 text-xs text-muted">
      {failure ? t(`errors.usage.${failure}`) : t('limits.unavailable')}
      <button
        type="button"
        className="link"
        onClick={() => run(window.moly.refreshLimits(accountId).then(setFailure))}
      >
        {t('common.retry')}
      </button>
    </span>
  )
}

function TimedText({
  id,
  time
}: {
  id: 'limits.reachedReset' | 'limits.resetAt' | 'limits.asOf'
  time: string
}): React.JSX.Element {
  const [before, after] = t(id, { time: '\0' }).split('\0')
  return (
    <>
      {before}
      <span className="num">{time}</span>
      {after}
    </>
  )
}

function Meter({
  window,
  snapshot,
  now
}: {
  window: (typeof LIMIT_WINDOWS)[number]
  snapshot: LimitSnapshot | undefined
  now: Date
}): React.JSX.Element {
  const value: LimitWindow | null | undefined = snapshot?.[window]
  if (!value) return <span className="text-xs text-muted">{t('limits.unavailable')}</span>
  const measured = withoutElapsed(snapshot, now)?.[window]
  return (
    <span className="flex flex-wrap items-center gap-x-2">
      <UsageBar
        label={t(`limits.short.${window}`)}
        percent={measured?.usedPct ?? 0}
        pace={windowPace(window, measured?.resetsAt ?? null, now)}
        className="w-[72px]"
      />
      {reachedText(value, now) ? (
        <span className="text-xs">
          <TimedText
            id={resetPassed(value, now) ? 'limits.resetAt' : 'limits.reachedReset'}
            time={resetTime(value.resetsAt ?? '')}
          />
        </span>
      ) : (
        <>
          <span className="num w-[30px] text-right">
            {t('header.percent', { percent: ringPercent(value.usedPct) ?? 0 })}
          </span>
          {value.resetsAt && <span className="num text-muted">{resetTime(value.resetsAt)}</span>}
        </>
      )}
    </span>
  )
}
