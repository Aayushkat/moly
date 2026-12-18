import type { SetupCheck } from '../../../shared/types'
import { t } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'

export function CheckRow({
  title,
  detail,
  check,
  loading,
  children
}: {
  title: string
  detail: string
  check?: SetupCheck
  loading: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const glyph = loading
    ? 'running'
    : check?.status === 'passed'
      ? 'done'
      : check?.status === 'failed'
        ? 'error'
        : 'idle'
  const failed = !loading && check?.status === 'failed'
  return (
    <div className="flex items-start gap-2.5">
      <span className="pt-0.5">
        <StatusGlyph state={glyph} />
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-[13px] font-medium">{title}</h3>
        <p
          role={failed ? 'alert' : undefined}
          className={`text-xs leading-[18px] ${failed ? 'text-st-error' : 'text-muted'}`}
        >
          {loading ? t('ticketSource.checking') : check?.message}
        </p>
        <p className="text-xs leading-[18px] text-muted">{detail}</p>
      </div>
      {children}
    </div>
  )
}
