import { useState } from 'react'
import type { AccountFreeze } from '../../../shared/types'
import { resetTime } from '../format'
import { t } from '../strings/t'

type Period = 'reset' | 'unfrozen'
type Scope = 'space' | 'all'

function Choice({
  label,
  checked,
  autoFocus = false,
  onSelect
}: {
  label: string
  checked: boolean
  autoFocus?: boolean
  onSelect: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      autoFocus={autoFocus}
      onClick={onSelect}
      className={`rounded-md border px-2 py-1 text-left text-xs font-normal ${checked ? 'border-accent bg-sel' : 'border-line-strong'}`}
    >
      {label}
    </button>
  )
}

export function AccountFreezeForm({
  reset,
  spaceId,
  onConfirm,
  onCancel
}: {
  reset: string | null
  spaceId: string
  onConfirm: (freeze: AccountFreeze) => void
  onCancel: () => void
}): React.JSX.Element {
  const [picked, setPicked] = useState<Period>('reset')
  const [scope, setScope] = useState<Scope>('space')
  const period = reset ? picked : 'unfrozen'
  return (
    <div className="space-y-2 px-2 pt-1 pb-2">
      <div role="radiogroup" aria-label={t('limits.freeze.periodLabel')} className="grid gap-1">
        <span className="text-[11px] font-semibold text-muted">
          {t('limits.freeze.periodLabel')}
        </span>
        {reset && (
          <Choice
            label={t('limits.freeze.untilReset', { time: resetTime(reset) })}
            checked={period === 'reset'}
            autoFocus
            onSelect={() => setPicked('reset')}
          />
        )}
        <Choice
          label={t('limits.freeze.untilUnfrozen')}
          checked={period === 'unfrozen'}
          autoFocus={!reset}
          onSelect={() => setPicked('unfrozen')}
        />
      </div>
      <div role="radiogroup" aria-label={t('limits.freeze.scopeLabel')} className="grid gap-1">
        <span className="text-[11px] font-semibold text-muted">
          {t('limits.freeze.scopeLabel')}
        </span>
        <Choice
          label={t('limits.freeze.thisSpace')}
          checked={scope === 'space'}
          onSelect={() => setScope('space')}
        />
        <Choice
          label={t('limits.freeze.allSpaces')}
          checked={scope === 'all'}
          onSelect={() => setScope('all')}
        />
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() =>
            onConfirm({
              spaceId: scope === 'all' ? null : spaceId,
              until: period === 'reset' ? reset : null
            })
          }
        >
          {t('limits.freeze.confirm')}
        </button>
      </div>
    </div>
  )
}
