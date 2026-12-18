import { useState, type ReactNode } from 'react'
import { Folder, GitBranch, MessageSquare, Trash2 } from 'lucide-react'
import type { HandOverWay } from '../../../shared/orchestrator/hand-over'
import { sessionWorking } from '../../../shared/background'
import { isLiveSession } from '../../../shared/sessions'
import { useMoly } from '../store'
import { plural, t } from '../strings/t'
import { ConfirmDialog } from './ConfirmDialog'
import { StatusGlyph } from './StatusGlyph'

function Choice({
  checked,
  disabled = false,
  onSelect,
  children
}: {
  checked: boolean
  disabled?: boolean
  onSelect: () => void
  children: ReactNode
}): React.JSX.Element {
  return (
    <label
      className={`flex min-w-0 items-start gap-2.5 rounded-lg border px-3 py-2.5 ${
        checked ? 'border-accent shadow-[0_0_0_1px_var(--accent)]' : 'border-line-strong'
      } ${disabled ? 'opacity-60' : 'cursor-pointer'}`}
    >
      <input
        type="radio"
        name="hand-over-way"
        className="mt-0.5 accent-[var(--accent)]"
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
      />
      <span className="grid min-w-0 flex-1 grid-cols-1 gap-0.5 [overflow-wrap:anywhere]">
        {children}
      </span>
    </label>
  )
}

function DeletedItem({
  icon,
  children
}: {
  icon: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <li className="flex items-start gap-1.5 text-fg-2 [&_.lucide]:mt-0.5 [&_.lucide]:size-3.5 [&_.lucide]:flex-none">
      <Trash2 aria-hidden className="text-st-error" />
      {icon}
      <span className="min-w-0">{children}</span>
    </li>
  )
}

// Asks whether the orchestrator takes this session's work on a branch of its own, or the task's
// whole branch, naming what that branch's merge deletes.
export function HandOverDialog({
  sessionId,
  onConfirm,
  onClose
}: {
  sessionId: string
  onConfirm: (way: HandOverWay) => Promise<void>
  onClose: () => void
}): React.JSX.Element | null {
  const state = useMoly((store) => store.state)
  const session = state?.sessions.find(({ id }) => id === sessionId)
  // A session mid-turn cannot go alone, as its branch's tip does not hold its work yet.
  const working = session !== undefined && sessionWorking(session)
  const [picked, setWay] = useState<HandOverWay>('session')
  const way = working ? 'branch' : picked
  const task = state?.tasks.find(({ id }) => id === session?.taskId)
  if (!state || !session || !task) return null
  const ofTask = state.sessions.filter(({ taskId }) => taskId === task.id)
  const live = ofTask.filter((one) => isLiveSession(one))
  const earlier = ofTask.filter((one) => !isLiveSession(one, { includeRemoving: true })).length
  return (
    <ConfirmDialog
      title={t('orchestrator.handOver.action')}
      subtitle={`${task.title} · ${task.branch}`}
      confirmLabel={t(
        way === 'session'
          ? 'orchestrator.handOver.dialog.confirmSession'
          : 'orchestrator.handOver.dialog.confirmBranch'
      )}
      busyLabel={t('orchestrator.handOver.dialog.handing')}
      danger={way === 'branch'}
      width="w-[500px]"
      onConfirm={() => onConfirm(way)}
      onClose={onClose}
    >
      <div
        role="radiogroup"
        aria-label={t('orchestrator.handOver.action')}
        className="grid min-w-0 grid-cols-1 gap-2"
      >
        <Choice checked={way === 'session'} disabled={working} onSelect={() => setWay('session')}>
          <span className="font-semibold">
            {t('orchestrator.handOver.dialog.session')}
            <span className="ml-1.5 text-[11.5px] font-normal text-muted">
              {t('orchestrator.handOver.dialog.recommended')}
            </span>
          </span>
          <span className="text-fg-2">
            {t(
              live.length > 1
                ? 'orchestrator.handOver.dialog.sessionBody'
                : 'orchestrator.handOver.dialog.sessionBodyAlone',
              { session: session.name }
            )}
          </span>
          <span className="mt-1 text-xs text-muted">
            {t('orchestrator.handOver.dialog.sessionNote')}
          </span>
          {working && (
            <span className="mt-1 text-xs text-fg-2">
              {t('orchestrator.handOver.sessionWorking', { session: session.name })}
            </span>
          )}
        </Choice>
        <Choice checked={way === 'branch'} onSelect={() => setWay('branch')}>
          <span className="font-semibold">{t('orchestrator.handOver.dialog.branch')}</span>
          <span className="text-fg-2">{t('orchestrator.handOver.dialog.branchBody')}</span>
          <ul
            aria-label={t('orchestrator.handOver.dialog.branchBody')}
            className="mt-1.5 grid gap-1"
          >
            <DeletedItem icon={<GitBranch aria-hidden />}>
              <span className="font-mono text-[11.5px]">{task.branch}</span>
            </DeletedItem>
            <DeletedItem icon={<Folder aria-hidden />}>
              <span className="font-mono text-[11.5px]">{task.worktreePath}</span>
            </DeletedItem>
            {live.map((one) => (
              <DeletedItem key={one.id} icon={<MessageSquare aria-hidden />}>
                {one.name}
                {one.status === 'running' && (
                  <span className="ml-1.5 inline-flex items-center gap-1 text-xs text-muted">
                    <StatusGlyph state="running" />
                    {t('orchestrator.handOver.dialog.workingNow')}
                  </span>
                )}
              </DeletedItem>
            ))}
            {earlier > 0 && (
              <DeletedItem icon={<MessageSquare aria-hidden />}>
                {plural('orchestrator.handOver.dialog.earlier', earlier)}
              </DeletedItem>
            )}
          </ul>
        </Choice>
      </div>
    </ConfirmDialog>
  )
}
