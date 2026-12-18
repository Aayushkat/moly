import { durationLabel, resetTime } from '../format'
import { useNow } from '../hooks'
import { t } from '../strings/t'
import { pauseText } from '../limits'
import { useMoly } from '../store'

export function PausedStatus({ until }: { until: string }): React.JSX.Element | null {
  const auto = useMoly((store) => store.state?.settings.switching.autoContinueAtReset)
  const now = useNow(1000)
  if (auto === undefined) return null
  const countdown = durationLabel(Math.max(0, (Date.parse(until) - now.getTime()) / 1000))
  const text = pauseText(until, auto)
  const [before, after] = t(auto ? 'limits.pausedContinue' : 'limits.pausedReset', {
    time: '\0'
  }).split('\0')
  return (
    <span title={`${text} · ${countdown}`}>
      {before}
      <span className="num">{resetTime(until)}</span>
      {after}
      <span className="sep">·</span>
      <span className="num">{countdown}</span>
    </span>
  )
}
