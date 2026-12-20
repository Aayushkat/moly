import { pauseOffscreen } from '../offscreen-motion'
import { useEffect, useId, useState } from 'react'
import type { Activity } from '../live-activity'
import { durationLabel } from '../format'
import { StatusGlyph } from './StatusGlyph'
import { Markdown } from './aui/markdown'
import { t } from '../strings/t'

export function LiveActivity({
  activity,
  startedAt
}: {
  activity: Activity | null
  startedAt?: string
}): React.JSX.Element | null {
  const [mountedAt, setMountedAt] = useState(Date.now)
  const [now, setNow] = useState(Date.now)
  const [expanded, setExpanded] = useState<string | null>(null)
  const thoughtId = useId()
  const active = activity !== null
  useEffect(() => {
    if (!active) return
    return watchClock((now, initial) => {
      setNow(now)
      if (initial) setMountedAt(now)
    })
  }, [active, startedAt])
  if (!activity) return null
  const start = startedAt ? Date.parse(startedAt) : mountedAt
  const seconds = Number.isFinite(start) ? Math.max(0, Math.floor((now - start) / 1000)) : 0
  const retry = activity.retry
  const open = activity.itemId !== undefined && expanded === activity.itemId
  return (
    <div
      ref={pauseOffscreen}
      role="status"
      data-live-activity
      title={retry?.title}
      className="min-w-0 text-xs text-muted"
    >
      <div className="flex min-w-0 items-center gap-2">
        <StatusGlyph state={retry ? 'warning' : 'running'} />
        {activity.thought ? (
          <button
            type="button"
            className={`min-w-0 truncate text-left ${open ? '' : 'live-activity-text'}`}
            aria-expanded={open}
            aria-controls={thoughtId}
            onClick={() => setExpanded(open ? null : (activity.itemId ?? null))}
          >
            {activity.label}
          </button>
        ) : (
          <span className={`min-w-0 truncate ${retry ? 'text-fg-2' : 'live-activity-text'}`}>
            {activity.label}
          </span>
        )}
        {retry?.count && (
          <span className="flex-none whitespace-nowrap text-fg-2">{retry.count}</span>
        )}
        <span className="num ml-auto flex-none whitespace-nowrap">
          {retry ? t('chat.retryWaited', { time: durationLabel(seconds) }) : durationLabel(seconds)}
        </span>
      </div>
      {open && activity.thought && (
        <div
          id={thoughtId}
          className="mt-1 max-h-[50vh] min-w-0 overflow-y-auto [overflow-wrap:anywhere]"
        >
          <Markdown text={activity.thought} />
        </div>
      )}
    </div>
  )
}

function watchClock(update: (now: number, initial: boolean) => void): () => void {
  update(Date.now(), true)
  const timer = setInterval(() => update(Date.now(), false), 1000)
  return () => clearInterval(timer)
}
