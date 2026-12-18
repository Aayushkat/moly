import { t } from '../strings/t'

export function RefusedMoveTooltip({
  className,
  fixed = false
}: {
  className: string
  fixed?: boolean
}): React.JSX.Element {
  return (
    <span
      role="tooltip"
      className={`pointer-events-none ${fixed ? 'refused-move-fixed fixed' : 'absolute'} z-50 rounded border border-line bg-bg-side p-2 text-xs ${className}`}
    >
      {t('space.moveRefused')}
    </span>
  )
}
