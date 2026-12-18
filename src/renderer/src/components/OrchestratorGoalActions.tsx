import { ArrowDown, ArrowUp, Pause, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { GoalMove } from '../../../shared/orchestrator/goal-move'
import type { OrchestratorGoal } from '../../../shared/orchestrator/state'
import { goalHeadline } from '../orchestrator-rows'
import { run } from '../store'
import { t } from '../strings/t'
import { ConfirmAsk } from './OrchestratorPanelRows'
import { RowMenu } from './RowMenu'

const MENU_WIDTH = 250

// The row's title button stretches an overlay over the whole row (after:inset-0), so the controls
// are `relative` to stay above it. Dropping deletes the goal's worktrees: the menu entry only asks.
export function GoalActions({
  projectId,
  goal
}: {
  projectId: string
  goal: OrchestratorGoal
}): React.JSX.Element {
  const { headline } = goalHeadline(goal)
  const [dropping, setDropping] = useState(false)
  const holdButton = useRef<HTMLButtonElement>(null)
  const kept = useRef(false)
  useEffect(() => {
    if (dropping || !kept.current) return
    kept.current = false
    holdButton.current?.focus()
  }, [dropping])
  const hold = (): void => run(window.moly.holdOrchestratorGoal(projectId, goal.id))
  const move = (to: GoalMove): void => run(window.moly.moveOrchestratorGoal(projectId, goal.id, to))
  if (dropping)
    return (
      <ConfirmAsk
        ask={t('orchestrator.goalMenu.dropAsk')}
        confirm={t('orchestrator.goalMenu.dropConfirm')}
        onConfirm={() => {
          setDropping(false)
          run(window.moly.cancelOrchestratorGoal(projectId, goal.id))
        }}
        onKeep={() => {
          kept.current = true
          setDropping(false)
        }}
      />
    )
  return (
    <>
      <button
        ref={holdButton}
        type="button"
        className="icon-btn sm relative opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 focus-visible:opacity-100"
        aria-label={t('orchestrator.hold.holdGoal', { title: headline })}
        title={t('orchestrator.hold.hold')}
        onClick={hold}
      >
        <Pause />
      </button>
      <RowMenu
        className="relative"
        width={MENU_WIDTH}
        label={t('orchestrator.goalMenu.label', { title: headline })}
      >
        <Entry icon={<Pause />} hint={t('orchestrator.hold.holdHint')} onClick={hold}>
          {t('orchestrator.hold.hold')}
        </Entry>
        <Entry
          icon={<ArrowUp />}
          hint={t('orchestrator.goalMenu.takeNextHint')}
          onClick={() => move('next')}
        >
          {t('orchestrator.goalMenu.takeNext')}
        </Entry>
        <Entry icon={<ArrowDown />} onClick={() => move('end')}>
          {t('orchestrator.goalMenu.moveToEnd')}
        </Entry>
        <div role="separator" className="my-1 border-t border-line" />
        <Entry icon={<X />} onClick={() => setDropping(true)}>
          {t('orchestrator.goalMenu.drop')}
        </Entry>
      </RowMenu>
    </>
  )
}

function Entry({
  icon,
  hint,
  onClick,
  children
}: {
  icon: ReactNode
  hint?: string
  onClick: () => void
  children: ReactNode
}): React.JSX.Element {
  return (
    <button type="button" role="menuitem" className="menu-item items-start" onClick={onClick}>
      <span className="mt-px flex-none [&>svg]:size-3.5 [&>svg]:text-muted">{icon}</span>
      <span className="grid min-w-0">
        {children}
        {hint && <small className="text-[11px] leading-[15px] text-muted">{hint}</small>}
      </span>
    </button>
  )
}
