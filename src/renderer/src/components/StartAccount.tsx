import type { LimitSnapshot } from '../../../shared/types'
import { liveUsedPct, remainingPct, type AccountOption } from '../../../shared/start-accounts'
import { t } from '../strings/t'
import { ringPercent } from '../limits'
import { UsageRing } from './UsageRing'

export function StartAccount({
  account,
  snapshot,
  now,
  best = false,
  summary = false,
  frozen = false
}: {
  account: AccountOption
  snapshot: LimitSnapshot | undefined
  now: number
  best?: boolean
  summary?: boolean
  frozen?: boolean
}): React.JSX.Element {
  const remaining = remainingPct(snapshot, now)
  return (
    <span
      className={`flex items-center gap-1.5 ${frozen ? 'text-muted' : remaining === 0 ? 'opacity-50' : ''}`}
    >
      {!summary && (remaining !== null || frozen) && (
        <UsageRing
          vendor={account.vendor}
          fiveHour={ringPercent(liveUsedPct(snapshot?.fiveHour, now))}
          weekly={liveUsedPct(snapshot?.weekly, now)}
          frozen={frozen}
          className="compact"
        />
      )}
      <span>{account.label}</span> <span aria-hidden="true">{t('newSession.separator')}</span>{' '}
      <span className="text-muted">
        {frozen ? (
          t('limits.freeze.frozen')
        ) : remaining === null ? (
          t('limits.unavailable')
        ) : (
          <>
            <span className="num">{t('header.percent', { percent: Math.round(remaining) })}</span>{' '}
            {t('newTask.left')}
          </>
        )}
      </span>
      {best && (
        <>
          {' '}
          <span className="text-muted">{t('newTask.best')}</span>
        </>
      )}
    </span>
  )
}
