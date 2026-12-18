import { useRef, useState } from 'react'
import { X } from 'lucide-react'
import { SESSION_NAME_MAX_CHARS } from '../../../shared/sessions'
import type { Session } from '../../../shared/types'
import { run } from '../store'
import { t } from '../strings/t'

// Enter or a click outside saves; Esc keeps the old name; an empty name restores the default.
export function SessionNameField({
  session,
  editable = true,
  className = ''
}: {
  session: Session
  editable?: boolean
  className?: string
}): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  // The field can blur while it unmounts after Enter or Esc; only the first finish counts.
  const finished = useRef(false)
  const finish = (save: boolean): void => {
    if (draft === null || finished.current) return
    finished.current = true
    setDraft(null)
    if (save && draft !== session.name)
      run(window.moly.renameSession(session.id, draft), session.id)
  }
  if (draft === null)
    return editable ? (
      <button
        type="button"
        className={`session-name truncate ${className}`}
        title={t('session.rename')}
        onClick={() => {
          finished.current = false
          setDraft(session.name)
        }}
      >
        {session.name}
      </button>
    ) : (
      <span className={`truncate ${className}`}>{session.name}</span>
    )
  // The clear button keeps focus in the field on mousedown, so blur means a click outside.
  const keepFocus = (event: React.MouseEvent): void => event.preventDefault()
  return (
    <span className={`session-name-edit ${className}`}>
      <span className="relative flex min-w-0 flex-1 items-center">
        <input
          ref={input}
          className="session-name-input"
          aria-label={t('session.nameField')}
          value={draft}
          maxLength={SESSION_NAME_MAX_CHARS}
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Enter') finish(true)
            if (event.key === 'Escape') finish(false)
          }}
        />
        {draft !== '' && (
          <button
            type="button"
            className="icon-btn sm absolute right-0 size-[22px]"
            aria-label={t('session.clearName')}
            title={t('session.clearName')}
            onMouseDown={keepFocus}
            onClick={() => {
              setDraft('')
              input.current?.focus()
            }}
          >
            <X />
          </button>
        )}
      </span>
    </span>
  )
}
