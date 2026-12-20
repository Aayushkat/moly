import { CircleCheck, GitFork, RotateCcw, Undo2, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { errorMessage, messageTimeLabel } from '../../format'
import { useNow } from '../../hooks'
import { plural, t } from '../../strings/t'
import { replyActionClasses } from './copy-reveal'
import { ForkDialog, RestoreDialog } from './ReplyRewindDialogs'
import { noteView } from './rewind-note'
import type { RewindTarget } from './use-reply-rewind'

// The reply's restore state, shown without hovering: why an action is off, or the banner of a
// restore with its Undo.
export function RewindStatus({ target }: { target: RewindTarget }): React.JSX.Element | null {
  const { note, restored } = target.rewind
  const now = useNow()
  const [undoing, setUndoing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!note && !restored) return null
  const undo = (restoreId: string): void => {
    setUndoing(true)
    setError(null)
    window.moly
      .undoRestore(target.taskId, restoreId)
      .catch((failure: unknown) => setError(errorMessage(failure)))
      .finally(() => setUndoing(false))
  }
  const view = note && noteView(note)
  return (
    <>
      {restored && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-line-strong px-2.5 py-2"
        >
          <CircleCheck className="lucide size-3.5 flex-none text-st-done" aria-hidden />
          <span className="grid min-w-0 flex-1">
            <b className="font-medium text-fg">{t('rewind.restored')}</b>
            <span className="text-xs text-muted">
              <span className="num">{plural('rewind.files', restored.files)}</span>
              {' · '}
              <time dateTime={restored.at}>{messageTimeLabel(restored.at, now)}</time>
              {' · '}
              {restored.later > 0
                ? plural('rewind.laterToo', restored.later)
                : t('rewind.thisReply')}
            </span>
          </span>
          <button
            type="button"
            className="btn"
            disabled={undoing}
            onClick={() => undo(restored.restoreId)}
          >
            <Undo2 aria-hidden />
            {t(undoing ? 'rewind.undoing' : 'rewind.undo')}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-st-error">
          {error}
        </p>
      )}
      {view && (
        <p className="-mt-1 inline-flex items-center gap-1.5 text-[11px] text-muted">
          <view.Icon
            className={`lucide size-3 flex-none ${view.spin ? 'animate-spin' : ''}`}
            aria-hidden
          />
          {view.text}
        </p>
      )}
    </>
  )
}

// The Restore files and Fork from here buttons, for the reply's hover row.
export function RewindButtons({
  target,
  text
}: {
  target: RewindTarget
  text?: string
}): React.JSX.Element | null {
  const { restore, fork, files } = target.rewind
  const [open, setOpen] = useState<'restore' | 'fork' | null>(null)
  if (!restore && !fork) return null
  const button = (
    kind: 'restore' | 'fork',
    state: 'ready' | 'off',
    Icon: LucideIcon,
    title?: string
  ): React.JSX.Element => (
    <button
      type="button"
      className={`${replyActionClasses(false)} ${state === 'off' ? 'text-faint line-through hover:bg-transparent' : ''}`}
      aria-disabled={state === 'off'}
      title={title}
      onClick={() => {
        if (state === 'ready') setOpen(kind)
      }}
    >
      <Icon className="lucide size-3 text-current" aria-hidden />
      {t(kind === 'restore' ? 'rewind.restore' : 'rewind.fork')}
    </button>
  )
  return (
    <>
      {restore && button('restore', restore, RotateCcw)}
      {restore === 'ready' && files !== null && (
        <span className="num">{plural('rewind.files', files)}</span>
      )}
      {fork &&
        button(
          'fork',
          fork,
          GitFork,
          fork === 'off' && target.rewind.note?.kind !== 'running'
            ? t('errors.fork.noMessageId')
            : undefined
        )}
      {/* The hover row it sits in turns pointer events off whenever the pointer leaves the reply. */}
      {open &&
        createPortal(
          open === 'restore' ? (
            <RestoreDialog target={target} onClose={() => setOpen(null)} />
          ) : (
            <ForkDialog target={target} text={text} onClose={() => setOpen(null)} />
          ),
          document.body
        )}
    </>
  )
}
