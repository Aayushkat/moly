import { useEffect, useRef, useState } from 'react'
import { t } from '../../strings/t'

// A video keeps clicks on itself for its controls; only the backdrop closes it.
export function ZoomDialog({
  src,
  kind = 'image',
  onClose
}: {
  src: string
  kind?: 'image' | 'video'
  onClose: () => void
}): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])
  return (
    <dialog
      ref={dialog}
      closedby="any"
      aria-label={t(kind === 'video' ? 'chat.video' : 'chat.image')}
      className="m-auto max-h-none max-w-none bg-transparent p-0 backdrop:bg-scrim"
      onClose={onClose}
      onClick={(event) => {
        if (kind === 'image' || event.target === event.currentTarget) dialog.current?.close()
      }}
    >
      {kind === 'video' ? (
        <video src={src} controls autoPlay className="max-h-[90vh] max-w-[90vw] rounded-md" />
      ) : (
        <img
          src={src}
          alt=""
          className="max-h-[90vh] max-w-[90vw] cursor-zoom-out rounded-md object-contain"
        />
      )}
    </dialog>
  )
}

// A chat image opens at full size in a modal; Esc, a click or the backdrop closes it.
export function ZoomableImage({
  src,
  className,
  onError
}: {
  src: string
  className: string
  onError?: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="self-start cursor-zoom-in"
        aria-label={t('chat.openImage')}
        onClick={() => setOpen(true)}
      >
        <img src={src} alt="" className={className} onError={onError} />
      </button>
      {open && <ZoomDialog src={src} onClose={() => setOpen(false)} />}
    </>
  )
}
