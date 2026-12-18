import { LIMIT_WINDOWS, type AgentKind, type LimitSnapshot } from '../../../shared/types'
import { UsageBar } from '../UsageBar'
import { clockTime, resetTime } from '../format'
import { useNow } from '../hooks'
import { hasFiveHourWindow, reachedText, ringPercent, withoutElapsed } from '../limits'
import { usageTone } from '../usage-bar'
import { t } from '../strings/t'

export function AccountUsageCard({
  vendor,
  snapshot
}: {
  vendor: AgentKind
  snapshot: LimitSnapshot | undefined
}): React.JSX.Element {
  const now = useNow()
  const shown = withoutElapsed(snapshot, now)
  return (
    <>
      {LIMIT_WINDOWS.filter((key) => key === 'weekly' || hasFiveHourWindow(vendor)).map((key) => {
        const value = snapshot?.[key]
        const percent = ringPercent(shown?.[key]?.usedPct)
        const reached = reachedText(value, now)
        const full = percent !== undefined && usageTone(percent) === 'full'
        return (
          <div key={key} className="space-y-1">
            <div className="detail-row text-xs">
              <span className="text-muted first-letter:uppercase">{t(`limits.window.${key}`)}</span>
              <span className="num">
                {percent !== undefined
                  ? t('limits.used', { percent })
                  : reached
                    ? t('limits.noPercent')
                    : t('limits.unavailable')}
              </span>
            </div>
            <UsageBar label={t(`limits.window.${key}`)} percent={percent} className="w-full" />
            <p
              className={`text-[11px] first-letter:uppercase ${full ? 'text-st-error' : 'text-muted'}`}
            >
              {reached ??
                (value?.resetsAt
                  ? t('limits.resets', { time: resetTime(value.resetsAt) })
                  : full
                    ? t('limits.reached')
                    : null)}
            </p>
          </div>
        )
      })}
      {!hasFiveHourWindow(vendor) && (
        <p className="text-[11px] text-muted">{t('limits.noFiveHour')}</p>
      )}
      {snapshot?.stale && <p>{t('limits.asOf', { time: clockTime(snapshot.fetchedAt) })}</p>}
    </>
  )
}
