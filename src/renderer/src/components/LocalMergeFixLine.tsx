import { useState } from 'react'
import type { Session, Task } from '../../../shared/types'
import { run } from '../store'
import { plural, t } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'

// Under the session the clash trail names for as long as the trail says it is fixing, whether or not
// its turn has started yet; main shows the clash bar only once the fix is over, so the two never show
// together and a pending fix always has a Stop.
export function LocalMergeFixLine({
  session,
  task
}: {
  session: Session
  task: Task
}): React.JSX.Element | null {
  const [stopping, setStopping] = useState(false)
  const refused = task.localMerge?.refused
  const trail = refused?.kind === 'clash' ? refused.clash : undefined
  if (!refused || !trail?.fixing || trail.sessionId !== session.id) return null
  return (
    <div className="mb-1.5 flex h-[30px] items-center gap-2 rounded-md border border-line px-2.5 text-xs">
      <p role="status" className="flex min-w-0 flex-1 items-center gap-2">
        <StatusGlyph state="running" />
        <span className="truncate">
          {t('localMerge.fixing.text')}
          {refused.files.length > 0 && (
            <span className="text-muted">
              {' · '}
              {plural('localMerge.bar.fileCount', refused.files.length)}
            </span>
          )}
        </span>
      </p>
      <button
        type="button"
        className="btn btn-ghost"
        disabled={stopping}
        onClick={() => {
          setStopping(true)
          run(
            window.moly.stopLocalMergeFix(task.id).finally(() => setStopping(false)),
            session.id
          )
        }}
      >
        {t('localMerge.fixing.stop')}
      </button>
    </div>
  )
}
