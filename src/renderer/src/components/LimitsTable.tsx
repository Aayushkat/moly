import { Check, CirclePause, Gauge, type LucideIcon } from 'lucide-react'
import { Fragment } from 'react'
import { LIMIT_WINDOWS, type AppState, type LimitSnapshot } from '../../../shared/types'
import { needsAccountSignIn } from '../account-health'
import { clockTime } from '../format'
import { useNow } from '../hooks'
import {
  boardAccounts,
  limitsResetCell,
  limitsRow,
  modelRows,
  type BoardAccount,
  type CellTone,
  type ModelRow,
  type ResetCell
} from '../limits'
import { useMoly } from '../store'
import { t } from '../strings/t'
import { UsageBar } from '../UsageBar'
import { AgentLogo } from './AgentLogo'
import { SpaceTag } from './SpaceTag'

type WindowKey = (typeof LIMIT_WINDOWS)[number]

const HEAD = 'border-b border-line px-1.5 py-1 text-left text-[11px] font-medium text-muted'
const CELL = 'border-b border-line px-1.5 py-2 align-middle'
const JOINED_CELL = 'border-b border-transparent px-1.5 py-2 align-middle'
const MODEL_CELL = 'bg-fill px-1.5 py-1 align-middle'

export function LimitsTable({ state }: { state: AppState }): React.JSX.Element {
  const snapshots = useMoly((store) => store.limits)
  const health = useMoly((store) => store.accountHealth)
  const now = useNow()
  const rows = boardAccounts(state, snapshots).map((account) => {
    const signedOut = needsAccountSignIn(health[account.id])
    return {
      ...limitsRow(account, now),
      signedOut,
      models: signedOut ? [] : modelRows(account, now)
    }
  })
  if (!rows.length) return <p className="text-xs text-muted">{t('limits.table.none')}</p>
  return (
    <div className="overflow-x-auto">
      <table aria-label={t('limits.table.label')} className="num w-full min-w-[34rem] text-xs">
        <thead>
          <tr>
            <th className={HEAD}>{t('limits.table.account')}</th>
            {LIMIT_WINDOWS.map((key) => (
              <th key={key} className={HEAD}>
                {t(`limits.shortWindow.${key}`)}
              </th>
            ))}
            <th className={HEAD}>{t('limits.table.reset')}</th>
            <th className={HEAD}>{t('limits.table.spaces')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const cell = row.models.length ? JOINED_CELL : CELL
            return (
              <Fragment key={row.account.id}>
                <tr data-limits-row={row.account.id}>
                  <td className={`${cell} max-w-[11rem]`}>
                    <span className="flex min-w-0 items-center gap-2">
                      <AgentLogo agent={row.account.vendor} />
                      <span className="min-w-0">
                        <span className="block truncate text-fg" title={row.account.label}>
                          {row.account.label}
                        </span>
                        <StaleNote snapshot={row.account.snapshot} />
                      </span>
                    </span>
                  </td>
                  {row.signedOut ? (
                    <td colSpan={3} className={`${cell} text-st-error`}>
                      {t('accounts.signedOut')}
                    </td>
                  ) : (
                    <>
                      <td className={cell}>
                        <WindowMeter
                          account={row.account.accountLabel}
                          window="fiveHour"
                          percent={row.fiveHour}
                        />
                      </td>
                      <td className={cell}>
                        <WindowMeter
                          account={row.account.accountLabel}
                          window="weekly"
                          percent={row.weekly}
                        />
                      </td>
                      <td className={`${cell} whitespace-nowrap`}>
                        <Reset cell={limitsResetCell(row, state.grokUsage, now)} />
                      </td>
                    </>
                  )}
                  <td className={cell}>
                    <span className="flex flex-wrap gap-x-2 gap-y-1">
                      {row.account.spaces.length
                        ? row.account.spaces.map((space) => (
                            <SpaceTag key={space.id} space={space} always />
                          ))
                        : t('limits.table.empty')}
                    </span>
                  </td>
                </tr>
                {row.models.map((model, index) => (
                  <ModelLimitRow
                    key={model.family}
                    account={row.account}
                    model={model}
                    last={index === row.models.length - 1}
                  />
                ))}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function StaleNote({
  snapshot
}: {
  snapshot: LimitSnapshot | undefined
}): React.JSX.Element | null {
  if (!snapshot?.stale) return null
  return (
    <span className="block text-[11px] text-muted">
      {t('limits.asOf', { time: clockTime(snapshot.fetchedAt) })}
    </span>
  )
}

function WindowMeter({
  account,
  window,
  percent
}: {
  account: string
  window: WindowKey
  percent: number | undefined
}): React.JSX.Element {
  if (percent === undefined) return <span className="text-muted">{t('limits.table.empty')}</span>
  return (
    <span className="grid min-w-24 gap-0.5 text-[11px] text-muted">
      {t('limits.percentOnly', { percent })}
      <UsageBar
        label={t('limits.table.meter', { account, window: t(`limits.shortWindow.${window}`) })}
        percent={percent}
      />
    </span>
  )
}

function Reset({ cell }: { cell: ResetCell | null }): React.JSX.Element {
  if (!cell) return <span className="text-muted">{t('limits.table.empty')}</span>
  return <span className={cell.reached ? 'text-st-error' : 'text-muted'}>{cell.text}</span>
}

const TONE_GLYPH: Record<CellTone, { Icon: LucideIcon; color: string }> = {
  room: { Icon: Check, color: 'text-st-done' },
  near: { Icon: Gauge, color: 'text-st-paused' },
  full: { Icon: CirclePause, color: 'text-st-paused' }
}

function ModelLimitRow({
  account,
  model,
  last
}: {
  account: BoardAccount
  model: ModelRow
  last: boolean
}): React.JSX.Element {
  const cell = `${MODEL_CELL} border-b ${last ? 'border-line' : 'border-transparent'}`
  const { Icon, color } = TONE_GLYPH[model.tone]
  const name = t('limits.modelWeekly', { model: t(`limits.model.${model.family}`) })
  return (
    <tr data-limits-model={`${account.id}:${model.family}`}>
      <td className={`${cell} max-w-[11rem]`}>
        <span className="block truncate pl-6 text-fg-2" title={name}>
          {name}
        </span>
      </td>
      <td className={`${cell} text-muted`}>{t('limits.table.empty')}</td>
      <td className={cell}>
        <span className="grid min-w-24 gap-0.5 text-[11px] text-muted">
          <span className="flex items-center gap-1 whitespace-nowrap">
            <Icon aria-hidden className={`size-3.5 flex-none ${color}`} />
            <span className="text-fg-2">{t(`limits.tone.${model.tone}`)}</span>
            <span className="ml-auto">{t('limits.percentOnly', { percent: model.percent })}</span>
          </span>
          <UsageBar
            label={t('limits.table.meter', { account: account.accountLabel, window: name })}
            percent={model.percent}
            className="patterned"
          />
        </span>
      </td>
      <td className={`${cell} whitespace-nowrap`}>
        {model.reset ? (
          <span className={model.tone === 'full' ? 'font-semibold text-fg' : 'text-muted'}>
            {model.reset}
          </span>
        ) : (
          <span className="text-muted">{t('limits.table.empty')}</span>
        )}
      </td>
      <td className={cell} />
    </tr>
  )
}
