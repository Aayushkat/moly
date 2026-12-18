import { X } from 'lucide-react'
import { StatusGlyph } from './StatusGlyph'
import { t } from '../strings/t'

export function ErrorBanner({
  message,
  onRetry,
  onDismiss
}: {
  message: string
  onRetry?: () => void
  onDismiss?: () => void
}): React.JSX.Element {
  return (
    <div
      role="alert"
      className="flex flex-none items-center gap-2 border-b border-line py-2 pr-5 pl-6 text-xs text-st-error"
    >
      <StatusGlyph state="error" />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{message}</span>
      {onRetry && (
        <button type="button" className="btn" onClick={onRetry}>
          {t('common.retry')}
        </button>
      )}
      {onDismiss && (
        <button
          type="button"
          className="icon-btn sm"
          aria-label={t('common.dismiss')}
          onClick={onDismiss}
        >
          <X />
        </button>
      )}
    </div>
  )
}
