import { Snowflake } from 'lucide-react'
import type { ReactNode } from 'react'
import type { AgentKind } from '../../../shared/types'
import { hasFiveHourWindow, tightestPercent } from '../limits'
import { SEGMENT_DASH, SEGMENT_PATH_LENGTH, usageTone, usageWidth, weekDash } from '../usage-bar'

function SegmentedRing({
  radius,
  percent,
  inner
}: {
  radius: number
  percent: number
  inner: boolean
}): React.JSX.Element {
  const inset = inner ? 'usage-inner' : ''
  return (
    <>
      <circle
        cx="16"
        cy="16"
        r={radius}
        pathLength={SEGMENT_PATH_LENGTH}
        strokeDasharray={SEGMENT_DASH}
        className={`usage-track ${inset}`}
      />
      <circle
        cx="16"
        cy="16"
        r={radius}
        pathLength={SEGMENT_PATH_LENGTH}
        strokeDasharray={weekDash(percent)}
        className={`usage-value ${inset} ${usageTone(percent)}`}
      />
    </>
  )
}

export function UsageRing({
  vendor,
  fiveHour,
  weekly,
  unmetered = false,
  frozen = false,
  className,
  children
}: {
  vendor: AgentKind
  fiveHour: number | undefined
  weekly: number | undefined
  unmetered?: boolean
  frozen?: boolean
  className?: string
  children?: ReactNode
}): React.JSX.Element {
  const smooth = hasFiveHourWindow(vendor)
  const tightest = tightestPercent(vendor, fiveHour, weekly)
  return (
    <span
      className={`usage-ring ${tightest === undefined ? (unmetered ? '' : 'none') : usageTone(tightest)} ${frozen ? 'frozen' : ''} ${className ?? ''}`}
    >
      <svg viewBox="0 0 32 32" aria-hidden="true">
        {smooth ? (
          <>
            <circle cx="16" cy="16" r="13" className="usage-track" />
            {fiveHour !== undefined && (
              <circle
                cx="16"
                cy="16"
                r="13"
                pathLength="100"
                strokeDasharray={`${usageWidth(fiveHour)} 100`}
                className={`usage-value ${usageTone(fiveHour)}`}
              />
            )}
            {vendor === 'grok' ? (
              <circle cx="16" cy="16" r="9.5" className="usage-track usage-inner" />
            ) : (
              <SegmentedRing radius={9.5} percent={weekly ?? 0} inner />
            )}
          </>
        ) : (
          <SegmentedRing radius={13} percent={weekly ?? 0} inner={false} />
        )}
      </svg>
      {children}
      {frozen && <Snowflake className="usage-flake" aria-hidden="true" />}
    </span>
  )
}
