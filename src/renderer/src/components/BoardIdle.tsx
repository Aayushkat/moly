import { useState } from 'react'
import type { IdleWorktree } from '../board-menu'
import { ageLabel } from '../format'
import { useNow } from '../hooks'
import { selectTask } from '../store'
import { t } from '../strings/t'
import { BoardPage, BoardSection } from './BoardPage'
import { ConfirmDialog } from './ConfirmDialog'
import { SpaceTag } from './SpaceTag'
import { StatusGlyph } from './StatusGlyph'

const GROUPS = [
  { group: 'review', title: 'idle.review' },
  { group: 'finished', title: 'idle.finished' }
] as const

export function BoardIdle({
  idle,
  filtered
}: {
  idle: IdleWorktree[]
  filtered: boolean
}): React.JSX.Element {
  const now = useNow()
  return (
    <BoardPage lead={t('idle.lead')}>
      {idle.length === 0 ? (
        <p className="flex h-[34px] items-center gap-2 text-xs text-muted">
          <StatusGlyph state="done" />
          {t('idle.empty')}
        </p>
      ) : (
        GROUPS.map(({ group, title }) => {
          const rows = idle.filter((worktree) => worktree.group === group)
          return (
            rows.length > 0 && (
              <BoardSection key={group} title={t(title)} count={rows.length}>
                <ul>
                  {rows.map((worktree) => (
                    <IdleRow
                      key={worktree.lane.taskId}
                      worktree={worktree}
                      filtered={filtered}
                      now={now}
                    />
                  ))}
                </ul>
              </BoardSection>
            )
          )
        })
      )}
    </BoardPage>
  )
}

function IdleRow({
  worktree,
  filtered,
  now
}: {
  worktree: IdleWorktree
  filtered: boolean
  now: Date
}): React.JSX.Element {
  const { lane, latest } = worktree
  return (
    <li className="row group -mx-2 grid h-8 grid-cols-[14px_minmax(0,1fr)_180px_40px_150px] items-center gap-x-2.5 rounded-md px-2">
      <StatusGlyph state={worktree.stopped ? 'error' : 'idle'} />
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate">{lane.title}</span>
        {!filtered && <SpaceTag always space={lane.space} />}
      </span>
      <span className="truncate text-xs text-muted">{latest?.lastLine}</span>
      <span className="num text-right text-[11px] text-muted">
        {latest && ageLabel(latest.lastActiveAt, now)}
      </span>
      <span className="row-acts opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
        {lane.cleanable && <RemoveWorktree taskId={lane.taskId} title={lane.title} />}
        <button type="button" className="btn btn-ghost" onClick={() => selectTask(lane.taskId)}>
          {t('idle.open')}
        </button>
      </span>
      <button
        type="button"
        className="row-open rounded-md"
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => selectTask(lane.taskId)}
      />
    </li>
  )
}

function RemoveWorktree({ taskId, title }: { taskId: string; title: string }): React.JSX.Element {
  const [confirming, setConfirming] = useState(false)
  return (
    <>
      <button type="button" className="btn" onClick={() => setConfirming(true)}>
        {t('idle.remove')}
      </button>
      {confirming && (
        <ConfirmDialog
          title={t('idle.removeTitle', { title })}
          confirmLabel={t('idle.removeConfirm')}
          busyLabel={t('idle.removing')}
          onConfirm={async () => {
            const { reason } = await window.moly.cleanupTask(taskId)
            if (reason) throw new Error(reason)
          }}
          onClose={() => setConfirming(false)}
        >
          <p className="text-muted">{t('idle.removeBody')}</p>
        </ConfirmDialog>
      )}
    </>
  )
}
