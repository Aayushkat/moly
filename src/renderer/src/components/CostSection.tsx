import { useState } from 'react'
import { costTotals, type CostTotals } from '../../../shared/orchestrator/cost-totals'
import type {
  OrchestratorLimits,
  OrchestratorSettingsChange,
  OrchestratorState
} from '../../../shared/orchestrator/state'
import type { Session } from '../../../shared/types'
import { errorMessage, tokensLabel, usdLabel } from '../format'
import { useNow } from '../hooks'
import { t } from '../strings/t'
import { Section } from './Section'
import { SettingRow } from './SettingRows'

type Limit = keyof OrchestratorLimits

const LIMITS = [
  { key: 'goalLimitUsd', label: 'perGoal' },
  { key: 'dayLimitUsd', label: 'perDay' }
] as const satisfies readonly { key: Limit; label: 'perGoal' | 'perDay' }[]

export function CostSection({
  projectId,
  orchestrator,
  sessions,
  changeSettings
}: {
  projectId: string
  orchestrator: OrchestratorState
  sessions: readonly Session[]
  changeSettings: (next: OrchestratorSettingsChange) => void
}): React.JSX.Element {
  const [failure, setFailure] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const { settings } = orchestrator
  const totals = costTotals(orchestrator, sessions, useNow().getTime())

  const change = (key: Limit, value: number | null): Promise<boolean> => {
    setFailure(null)
    const limits: OrchestratorLimits = {
      goalLimitUsd: settings.goalLimitUsd,
      dayLimitUsd: settings.dayLimitUsd,
      [key]: value
    }
    return window.moly.setOrchestratorLimits(projectId, limits).then(
      () => true,
      (error: unknown) => {
        setFailure(errorMessage(error))
        return false
      }
    )
  }

  return (
    <Section
      title={t('orchestrator.costSection.title')}
      action={
        <button
          type="button"
          className="btn btn-ghost"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {t(open ? 'orchestrator.costSection.hide' : 'orchestrator.costSection.show')}
        </button>
      }
    >
      {open && (
        <>
          <p className="max-w-[600px] text-xs leading-[18px] text-muted">
            {t('orchestrator.limits.note')}
          </p>
          <SettingRow
            title={t('orchestrator.limits.showCost')}
            line={t(`orchestrator.limits.showCostLine.${settings.showCost ? 'on' : 'off'}`)}
            control={
              <button
                type="button"
                role="switch"
                className="toggle mt-0.5"
                aria-label={t('orchestrator.limits.showCost')}
                aria-checked={settings.showCost}
                onClick={() => changeSettings({ showCost: !settings.showCost })}
              />
            }
          />
          <div className="grid w-full gap-1">
            {LIMITS.map(({ key, label }) => (
              <LimitRow
                key={key}
                label={t(`orchestrator.limits.${label}`)}
                value={settings[key]}
                onChange={(value) => change(key, value)}
              />
            ))}
          </div>
          {failure && (
            <p role="alert" className="text-xs text-st-error">
              {failure}
            </p>
          )}
          <CostTotalsList totals={totals} />
        </>
      )}
    </Section>
  )
}

function CostTotalsList({ totals }: { totals: CostTotals }): React.JSX.Element {
  const rows = [
    ['today', totals.todayUsd],
    ['week', totals.weekUsd],
    ['allTime', totals.allTimeUsd]
  ] as const
  return (
    <div className="grid w-full gap-1">
      <p className="max-w-[600px] text-xs leading-[18px] text-muted">
        {t('orchestrator.costSection.note')}
      </p>
      <dl className="grid w-full gap-0.5 text-xs">
        {rows.map(([key, usd]) => (
          <div key={key} className="flex h-6 items-center justify-between text-muted">
            <dt>{t(`orchestrator.costSection.${key}`)}</dt>
            <dd className="num">{usdLabel(usd)}</dd>
          </div>
        ))}
      </dl>
      {totals.goals.map((goal) => (
        <div key={goal.goalId} className="grid gap-0.5 pt-1.5">
          <p className="flex min-w-0 items-center gap-2 text-xs text-fg-2">
            <span className="min-w-0 flex-1 truncate" title={goal.text}>
              {goal.text}
            </span>
            <span className="num shrink-0">
              {t('orchestrator.limits.spentToday', {
                amount: usdLabel(goal.usd),
                today: usdLabel(goal.todayUsd)
              })}
            </span>
          </p>
          <ul className="grid">
            {goal.tickets.map((ticket) => (
              <li
                key={ticket.taskId}
                className="flex min-h-6 min-w-0 items-center gap-2 text-xs text-muted"
              >
                <span className="min-w-0 flex-1 truncate" title={ticket.title}>
                  {ticket.title}
                </span>
                <span className="num shrink-0">
                  {t('orchestrator.costSection.ticket', {
                    amount:
                      ticket.usd === null
                        ? t('orchestrator.costSection.costNotReported')
                        : usdLabel(ticket.usd),
                    tokens:
                      ticket.tokens === null
                        ? t('orchestrator.costSection.tokensNotReported')
                        : t('orchestrator.costSection.tokens', {
                            count: tokensLabel(ticket.tokens)
                          }),
                    model: ticket.model ?? t('orchestrator.costSection.modelNotReported')
                  })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function LimitRow({
  label,
  value,
  onChange
}: {
  label: string
  value: number | null
  onChange: (value: number | null) => Promise<boolean>
}): React.JSX.Element {
  const [draft, setDraft] = useState(value === null ? '' : String(value))
  const [invalid, setInvalid] = useState(false)
  const amount = Number(draft)
  const save = (): void => {
    if (!Number.isFinite(amount) || amount <= 0) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    void onChange(amount)
  }
  return (
    <form
      className="flex min-h-8 flex-wrap items-center gap-2 text-[13px]"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <label className="flex items-center gap-2">
        <span className="w-24 shrink-0">{label}</span>
        <input
          className="input num h-7 w-24"
          inputMode="decimal"
          placeholder={t('orchestrator.limits.off')}
          aria-label={t('orchestrator.limits.amountLabel', { limit: label })}
          aria-invalid={invalid}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <button type="submit" className="btn" disabled={draft.trim() === ''}>
        {t('orchestrator.limits.set')}
      </button>
      {value !== null && (
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() =>
            void onChange(null).then((saved) => {
              if (saved) setDraft('')
            })
          }
        >
          {t('orchestrator.limits.turnOff')}
        </button>
      )}
      {invalid && (
        <p role="alert" className="w-full text-xs text-st-error">
          {t('orchestrator.limits.invalid')}
        </p>
      )}
    </form>
  )
}
