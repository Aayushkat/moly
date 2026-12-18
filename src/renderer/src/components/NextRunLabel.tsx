import { CalendarClock, Pause } from 'lucide-react'
import { nextRunAt } from '../../../shared/schedule-time'
import { dayClockTime } from '../format'
import { useNow } from '../hooks'
import type { Schedule } from '../../../shared/types'
import { t } from '../strings/t'

export function NextRunLabel({
  schedule,
  pausedHint
}: {
  schedule: Schedule
  pausedHint: string | undefined
}): React.JSX.Element | null {
  const now = useNow(60_000).getTime()
  if (schedule.pausedAt !== null)
    return (
      <span className="flex min-w-0 items-center gap-0.5" aria-label={pausedHint}>
        <Pause aria-hidden className="lucide size-3 shrink-0" />
        <span className="truncate">{t('schedules.pausedWord')}</span>
      </span>
    )
  const next = nextRunAt(schedule, now)
  if (next === null) return null
  const when = dayClockTime(new Date(next).toISOString())
  const label = t('schedules.next', { when })
  return (
    <span className="flex min-w-0 items-center gap-0.5" aria-label={label}>
      <CalendarClock aria-hidden className="lucide size-3 shrink-0" />
      <span className="truncate">{when}</span>
    </span>
  )
}
