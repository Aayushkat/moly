import { EyeOff, X } from 'lucide-react'
import type { Removed } from '../../../../shared/hidden-characters'
import { plural, t } from '../../strings/t'

interface HiddenCharactersNoticeProps {
  removed: Removed
  onDismiss: () => void
}

export function HiddenCharactersNotice({
  removed,
  onDismiss
}: HiddenCharactersNoticeProps): React.JSX.Element {
  const count = plural('chat.hiddenRemoved', removed.count)
  const kinds = removed.kinds.map((kind) => t(`chat.hiddenKinds.${kind}`)).join(', ')
  return (
    <div
      role="status"
      title={`${count} (${kinds})`}
      className="mx-2 mt-2 flex min-h-[30px] items-center gap-2 rounded-lg border border-line bg-(--bg-well) py-1 pr-1 pl-2 text-fg-2"
    >
      <EyeOff className="size-[15px] shrink-0 text-muted" aria-hidden />
      <div className="min-w-0 flex-1 truncate">
        <span className="font-medium text-fg">{count}</span>
        <span className="ml-1.5 text-[12px] text-muted">{kinds}</span>
      </div>
      <button
        type="button"
        className="icon-btn sm"
        aria-label={t('chat.hiddenDismiss')}
        title={t('chat.hiddenDismiss')}
        onClick={onDismiss}
      >
        <X />
      </button>
    </div>
  )
}
