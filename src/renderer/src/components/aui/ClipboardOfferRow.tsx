import { Paperclip, X } from 'lucide-react'
import { useMemo } from 'react'
import { toDataUrl } from '../../../../shared/prompt-images'
import type { ClipboardOffer } from '../../clipboard-offer'
import { base64 } from '../../prompt-images'
import { t } from '../../strings/t'

interface ClipboardOfferRowProps {
  offer: ClipboardOffer
  onAttach: () => void
  onDismiss: () => void
}

export function ClipboardOfferRow({
  offer,
  onAttach,
  onDismiss
}: ClipboardOfferRowProps): React.JSX.Element {
  const { bytes, width, height } = offer
  const preview = useMemo(() => toDataUrl({ mimeType: 'image/png', data: base64(bytes) }), [bytes])
  const title = t('images.offer.title')
  return (
    <div
      role="group"
      aria-label={title}
      className="mx-2 mt-2 grid grid-cols-[48px_1fr_auto_auto] items-center gap-2.5 rounded-lg border border-line bg-(--bg-well) p-1.5"
    >
      <img className="size-12 rounded-md border border-line object-cover" src={preview} alt="" />
      <div className="min-w-0">
        <div className="truncate font-medium">{title}</div>
        <div className="num text-[12px] text-muted">
          {t('images.offer.size', { width, height })}
        </div>
      </div>
      <button type="button" className="btn btn-primary" onClick={onAttach}>
        <Paperclip />
        {t('images.offer.attach')}
      </button>
      <button
        type="button"
        className="icon-btn sm"
        aria-label={t('images.offer.dismiss')}
        title={t('images.offer.dismiss')}
        onClick={onDismiss}
      >
        <X />
      </button>
    </div>
  )
}
