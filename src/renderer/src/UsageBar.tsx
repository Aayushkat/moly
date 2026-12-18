import { usageTone, usageWidth } from './usage-bar'
import { t } from './strings/t'

export function UsageBar({
  label,
  percent,
  pace = null,
  className = ''
}: {
  label: string
  percent: number | undefined
  pace?: number | null
  className?: string
}): React.JSX.Element | null {
  if (percent === undefined) return null
  return (
    <span
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={usageWidth(percent)}
      className={`bar ${className} ${usageTone(percent)}`}
    >
      <span style={{ width: `${usageWidth(percent)}%` }} />
      {pace !== null && (
        <i
          className="absolute -top-[3px] -bottom-[3px] w-px bg-fg opacity-55"
          style={{ left: `${pace}%` }}
          title={t('limits.pace', { percent: Math.round(pace) })}
        />
      )}
    </span>
  )
}
