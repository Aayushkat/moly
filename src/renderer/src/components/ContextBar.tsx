import { usageWidth } from '../usage-bar'
import { CONTEXT_WARN_FROM } from '../board-model'
import { t } from '../strings/t'

export function ContextBar(props: {
  fraction: number
  barWidth: string
  className: string
}): React.JSX.Element {
  const percent = Math.round(props.fraction * 100)
  return (
    <span
      className={`flex items-center gap-2 ${props.className}`}
      title={t('board.context', { percent })}
    >
      <span
        aria-hidden="true"
        className={`bar ${props.barWidth} ${props.fraction >= CONTEXT_WARN_FROM ? 'warn' : ''}`}
      >
        <span style={{ width: `${usageWidth(percent)}%` }} />
      </span>
      <span className="num">{t('header.percent', { percent })}</span>
    </span>
  )
}
