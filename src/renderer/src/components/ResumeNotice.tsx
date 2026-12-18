import { useEffect, useState } from 'react'
import type { SessionsContinuedEvent } from '../../../shared/types'
import { X } from 'lucide-react'
import { select, useMoly } from '../store'
import { plural, t } from '../strings/t'

export function ResumeNotice(): React.JSX.Element {
  const notices = useMoly((store) => store.resumeNotices)
  return (
    <div className="flex max-h-64 shrink-0 flex-col gap-2 overflow-y-auto empty:hidden">
      {notices.map((notice) => (
        <Notice key={notice.reason} notice={notice} />
      ))}
    </div>
  )
}

function dismissReason(reason: SessionsContinuedEvent['reason']): void {
  useMoly.setState(({ resumeNotices }) => ({
    resumeNotices: resumeNotices.filter((notice) => notice.reason !== reason)
  }))
}

function Notice({ notice }: { notice: SessionsContinuedEvent }): React.JSX.Element {
  const sessions = useMoly((store) => store.state?.sessions)
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    if (expanded) return
    const timer = setTimeout(() => dismissReason(notice.reason), 6000)
    return () => clearTimeout(timer)
  }, [notice, expanded])
  const continued = sessions?.filter(({ id }) => notice.sessionIds.includes(id)) ?? []
  const dismiss = (): void => {
    setExpanded(false)
    dismissReason(notice.reason)
  }
  return (
    <aside className="card p-4 shadow-lg">
      <div className="flex items-center gap-3">
        <p role="status">
          {plural('resumeNotice.continued', notice.sessionIds.length, {
            reason: t(`resumeNotice.${notice.reason}`)
          })}
        </p>
        <button
          className="btn btn-ghost"
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? 'resumeNotice.hide' : 'resumeNotice.view')}
        </button>
        <button
          className="btn btn-ghost"
          type="button"
          aria-label={t('resumeNotice.close')}
          onClick={dismiss}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      {expanded && (
        <ul className="mt-3 max-h-64 overflow-auto">
          {continued.map((session) => (
            <li key={session.id}>
              <button
                type="button"
                className="btn btn-ghost w-full truncate text-left"
                onClick={() => select(session.id)}
              >
                {session.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  )
}
