import { X } from 'lucide-react'
import { lidNoticeText } from '../lid-view'
import { useMoly } from '../store'
import { t } from '../strings/t'
import { LidGlyph } from './LidGlyph'

// Says once that the lid action or Mac sleep was put back at start after Moly ended without putting it back. It
// stays until dismissed, so a Moly that starts hidden in the tray still says it.
export function LidNotice(): React.JSX.Element | null {
  const putBack = useMoly((store) => store.lidNotice)
  if (!putBack) return null
  return (
    <aside className="card flex shrink-0 items-start gap-2 p-4 shadow-lg">
      <span className="mt-0.5">
        <LidGlyph kind="restored" />
      </span>
      <p role="status" className="min-w-0 flex-1">
        {lidNoticeText(putBack)}
      </p>
      <button
        className="btn btn-ghost"
        type="button"
        aria-label={t('settings.lid.dismissNotice')}
        onClick={() => useMoly.setState({ lidNotice: null })}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </aside>
  )
}
