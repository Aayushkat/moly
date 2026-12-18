import type { DataMessagePartProps } from '@assistant-ui/react'
import { Maximize2 } from 'lucide-react'
import { useContext, useEffect, useRef, useState } from 'react'
import {
  isHiggsfieldMedia,
  type HiggsfieldMedia,
  type MediaFailure,
  type MediaLoad
} from '../../../../shared/higgsfield'
import { t } from '../../strings/t'
import { StatusGlyph } from '../StatusGlyph'
import { Link } from './markdown'
import { MediaSession } from './media-session'
import { ZoomDialog, ZoomableImage } from './ZoomableImage'

type Shown = MediaLoad | { failure: MediaFailure | 'unplayable' } | null

const FRAME = 'max-h-80 max-w-full rounded-md border border-line'

export function MediaPart({ data }: Pick<DataMessagePartProps, 'data'>): React.JSX.Element | null {
  const sessionId = useContext(MediaSession)
  const media: unknown = data
  if (!sessionId || !isHiggsfieldMedia(media)) return null
  return <LocalMedia key={`${sessionId}\0${media.url}`} sessionId={sessionId} media={media} />
}

function LocalMedia({
  sessionId,
  media
}: {
  sessionId: string
  media: HiggsfieldMedia
}): React.JSX.Element {
  const [shown, setShown] = useState<Shown>(null)
  const { kind, url } = media
  useEffect(() => {
    let live = true
    window.moly.loadMedia(sessionId, { kind, url }).then(
      (load) => live && setShown(load),
      () => live && setShown({ failure: 'failed' })
    )
    return () => {
      live = false
    }
  }, [sessionId, kind, url])
  const noun = t(`chat.media.kind.${kind}`)
  if (!shown) return <p className="text-xs text-muted">{t('chat.media.loading', { kind: noun })}</p>
  if ('failure' in shown)
    return (
      <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
        <StatusGlyph state="error" />
        <span className="shrink-0 text-fg-2">
          {t(`chat.media.${shown.failure}`, { kind: noun })}
        </span>
        <span className="truncate">
          <Link href={url}>{url}</Link>
        </span>
      </p>
    )
  const unplayable = (): void => setShown({ failure: 'unplayable' })
  switch (kind) {
    case 'image':
      return <ZoomableImage src={shown.src} className={FRAME} onError={unplayable} />
    case 'video':
      return <VideoPlayer src={shown.src} onError={unplayable} />
    case 'audio':
      return (
        <audio
          controls
          preload="metadata"
          src={shown.src}
          aria-label={t('chat.audio')}
          className="w-80 max-w-full"
          onError={unplayable}
        />
      )
  }
}

// A native player whose first frame stands in as its poster; the corner button opens it large.
function VideoPlayer({ src, onError }: { src: string; onError: () => void }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const player = useRef<HTMLVideoElement>(null)
  return (
    <div className="group/video relative self-start">
      <video
        ref={player}
        controls
        preload="metadata"
        src={`${src}#t=0.1`}
        aria-label={t('chat.video')}
        className={`block ${FRAME}`}
        onError={onError}
      />
      <button
        type="button"
        className="icon-btn absolute top-1.5 right-1.5 border border-line bg-bg opacity-0 group-hover/video:opacity-100 focus-visible:opacity-100 hover:[&_.lucide]:text-fg"
        aria-label={t('chat.openVideo')}
        onClick={() => {
          player.current?.pause()
          setOpen(true)
        }}
      >
        <Maximize2 className="lucide" />
      </button>
      {open && <ZoomDialog src={src} kind="video" onClose={() => setOpen(false)} />}
    </div>
  )
}
