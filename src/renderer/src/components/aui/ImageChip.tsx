import { useState } from 'react'
import { t } from '../../strings/t'
import { ZoomDialog } from './ZoomableImage'

// The name of an image in a message's text; it opens the image like its thumbnail does.
export function ImageChip({ number, src }: { number: number; src: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="mx-px cursor-zoom-in rounded-[4px] border border-line bg-control px-1 align-baseline text-[11px] text-fg-2"
        onClick={() => setOpen(true)}
      >
        {t('images.chip', { number })}
      </button>
      {open && <ZoomDialog src={src} onClose={() => setOpen(false)} />}
    </>
  )
}
