import { ExternalLink } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { liveSessionsOn, moveTargets, type MoveTarget } from '../account-freeze'
import {
  LIMIT_WINDOWS,
  type AccountFreeze,
  type AgentKind,
  type AiAccount,
  type AppState,
  type LimitSnapshot,
  type Session
} from '../../../shared/types'
import { weeklyResetOf } from '../../../shared/start-accounts'
import { agentName, errorMessage } from '../format'
import { run } from '../store'
import {
  CLAUDE_USAGE_URL,
  frozenTag,
  windowCell,
  type BoardAccount,
  type WindowCell
} from '../limits'
import { t } from '../strings/t'
import { UsageBar } from '../UsageBar'
import { AccountFreezeForm } from './AccountFreezeForm'
import { AgentLogo } from './AgentLogo'
import { RowMenu } from './RowMenu'

// Name, one column per limit window, then the row menu.
const COLUMNS = LIMIT_WINDOWS.length + 2

export function LimitsHead(): React.JSX.Element {
  return (
    <thead>
      <tr>
        <th scope="col">
          <span className="sr-only">{t('limits.table.account')}</span>
        </th>
        {LIMIT_WINDOWS.map((key) => (
          <th key={key} scope="col">
            {t(`limits.shortWindow.${key}`)}
          </th>
        ))}
        <td />
      </tr>
    </thead>
  )
}

export function AgentHeading({ vendor }: { vendor: AgentKind }): React.JSX.Element {
  return (
    <tr>
      <th scope="colgroup" colSpan={COLUMNS}>
        <span className="limits-agent">
          <AgentLogo agent={vendor} title={null} />
          {agentName(vendor)}
        </span>
      </th>
    </tr>
  )
}

export function LimitsAccount({
  account,
  own,
  frozenUntil,
  spend,
  state,
  spaceId,
  limits,
  now,
  onMove
}: {
  account: BoardAccount
  own: AiAccount | undefined
  frozenUntil: string | null | undefined
  spend: string | null
  state: AppState
  spaceId: string
  limits: LimitSnapshot[]
  now: Date
  onMove: (targets: MoveTarget[]) => void
}): React.JSX.Element {
  const [freezing, setFreezing] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const fail = (error: unknown): void => setMessage(errorMessage(error))
  const move = (current: AppState, running: Session[]): void => {
    if (!running.length) return
    const found = moveTargets(current, limits, running, now.getTime())
    if (found.length) onMove(found)
    else setMessage(t('limits.freeze.noOther', { vendor: t(`vendor.${account.vendor}`) }))
  }
  return (
    <>
      <AccountRow
        account={account}
        now={now}
        frozenUntil={frozenUntil}
        spend={spend}
        actions={
          (own || account.vendor === 'claude') && (
            <AccountMenu
              label={account.label}
              showClaudeUsage={account.vendor === 'claude'}
              ownActions={
                own && {
                  frozen: frozenUntil !== undefined,
                  live: liveSessionsOn(state, own, spaceId),
                  onFreeze: () => {
                    setMessage(null)
                    setFreezing(true)
                  },
                  onUnfreeze: () => {
                    setMessage(null)
                    window.moly.unfreezeAccount(own.id).catch(fail)
                  },
                  onMove: (live) => {
                    setMessage(null)
                    move(state, live)
                  }
                }
              }
            />
          )
        }
      />
      {own && freezing && (
        <tr>
          <td colSpan={COLUMNS} className="limits-wide">
            <AccountFreezeForm
              reset={weeklyResetOf(account.snapshot, now.getTime())}
              spaceId={spaceId}
              onConfirm={(next: AccountFreeze) => {
                setMessage(null)
                window.moly
                  .freezeAccount(own.id, next)
                  .then((updated) => {
                    setFreezing(false)
                    move(updated, liveSessionsOn(updated, own, next.spaceId))
                  })
                  .catch(fail)
              }}
              onCancel={() => setFreezing(false)}
            />
          </td>
        </tr>
      )}
      {message && (
        <tr>
          <td colSpan={COLUMNS} className="limits-wide text-[11px] text-muted">
            <span role="alert">{message}</span>
          </td>
        </tr>
      )}
    </>
  )
}

interface OwnActions {
  frozen: boolean
  live: Session[]
  onFreeze: () => void
  onUnfreeze: () => void
  onMove: (live: Session[]) => void
}

function AccountMenu({
  label,
  showClaudeUsage,
  ownActions
}: {
  label: string
  showClaudeUsage: boolean
  ownActions: OwnActions | undefined
}): React.JSX.Element {
  return (
    <RowMenu className="-my-1" label={t('limits.rowMenu', { account: label })}>
      {ownActions && (
        <>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={ownActions.frozen ? ownActions.onUnfreeze : ownActions.onFreeze}
          >
            {ownActions.frozen ? t('limits.freeze.unfreeze') : t('limits.freeze.action')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            disabled={ownActions.live.length === 0}
            onClick={() => ownActions.onMove(ownActions.live)}
          >
            {ownActions.live.length ? t('limits.moveSessions') : t('limits.noSessionsToMove')}
          </button>
        </>
      )}
      {showClaudeUsage && (
        <button
          type="button"
          role="menuitem"
          className="menu-item"
          onClick={() => run(window.moly.openExternal(CLAUDE_USAGE_URL))}
        >
          <ExternalLink className="lucide size-3.5" />
          {t('limits.openClaudeUsage')}
        </button>
      )}
    </RowMenu>
  )
}

function AccountRow({
  account,
  now,
  frozenUntil,
  spend,
  actions
}: {
  account: BoardAccount
  now: Date
  frozenUntil: string | null | undefined
  spend: string | null
  actions: ReactNode
}): React.JSX.Element {
  const cells = LIMIT_WINDOWS.map((key) => ({ key, cell: windowCell(account, key, now) }))
  return (
    <tr className="limits-row group">
      <th scope="row" className="limits-name">
        <span className="block truncate" title={account.label}>
          {account.label}
        </span>
        {frozenUntil !== undefined && (
          <span className="limits-tag">{frozenTag(frozenUntil, now)}</span>
        )}
      </th>
      {spend !== null ? (
        <td colSpan={LIMIT_WINDOWS.length} className="text-fg-2">
          {t('limits.grokSpend', { cost: spend })}
        </td>
      ) : (
        cells.map(({ key, cell }) => (
          <td key={key}>
            <WindowCellView account={account.label} window={key} cell={cell} />
          </td>
        ))
      )}
      <td className="limits-actions">{actions}</td>
    </tr>
  )
}

function WindowCellView({
  account,
  window,
  cell
}: {
  account: string
  window: (typeof LIMIT_WINDOWS)[number]
  cell: WindowCell | null
}): React.JSX.Element {
  if (!cell) return <span className="limits-reset">{t('limits.table.empty')}</span>
  return (
    <span className="limits-cell">
      <span className="flex items-center gap-2">
        <UsageBar
          label={t('limits.table.meter', { account, window: t(`limits.shortWindow.${window}`) })}
          percent={cell.percent}
          className="min-w-0 flex-1"
        />
        <span className="num">{t('header.percent', { percent: cell.percent })}</span>
      </span>
      {cell.reset && (
        <span className={`limits-reset ${cell.tone === 'full' ? 'full' : ''}`}>{cell.reset}</span>
      )}
    </span>
  )
}
