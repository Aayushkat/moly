import { pauseOffscreen } from '../offscreen-motion'
import { useEffect, useState } from 'react'
import type { Activity } from '../live-activity'
import { durationLabel } from '../format'
import { StatusGlyph } from './StatusGlyph'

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
  const open = activity.itemId !== undefined && expanded === activity.itemId
  return (
    <div
      ref={pauseOffscreen}
      role="status"
      data-live-activity
      className="min-w-0 text-xs text-muted"
    >
      <div className="flex min-w-0 items-center gap-2">
        <StatusGlyph state="running" />
        {activity.thought ? (
          <button
            type="button"
            className={`min-w-0 text-left ${open ? 'flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]' : 'live-activity-text truncate'}`}
            aria-expanded={open}
            onClick={() => setExpanded(open ? null : (activity.itemId ?? null))}
          >
            {open ? activity.thought : activity.label}
          </button>
        ) : (
          <span className="live-activity-text min-w-0 truncate">{activity.label}</span>
        )}
        <span className="num ml-auto flex-none">{durationLabel(seconds)}</span>
      </div>
    </div>
  )
}

function watchClock(update: (now: number, initial: boolean) => void): () => void {
  update(Date.now(), true)
  const timer = setInterval(() => update(Date.now(), false), 1000)
  return () => clearInterval(timer)
}
