import { Zap } from 'lucide-react'
import { useEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { nearestWeeklyReset, workSessions } from '../../../shared/orchestrator/fast-mode'
import type { FastMode, OrchestratorState } from '../../../shared/orchestrator/state'
import type { AppState } from '../../../shared/types'
import {
  fastChipText,
  fastMark,
  fastModeChoice,
  fastModeChoices,
  fastStatusText
} from '../fast-mode-view'
import { useNow } from '../hooks'
import { snapshotOf } from '../limits'
import { loadOptions, run, useMoly } from '../store'
import { t } from '../strings/t'
import { ChoiceMenu } from './ChoiceMenu'

// On and off read apart by shape, filled or outlined, as well as by colour.
function Bolt({ on }: { on: boolean }): React.JSX.Element {
  return (
    <Zap
      className={`lucide size-3.5 ${on ? 'text-accent-ink' : ''}`}
      fill={on ? 'currentColor' : 'none'}
      aria-hidden="true"
    />
  )
}

// The weekly reset the menu offers to end at comes from the same snapshots main ends it at.
export function FastModeChip({
  state,
  orchestrator
}: {
  state: AppState
  orchestrator: OrchestratorState
}): React.JSX.Element {
  const limits = useMoly((store) => store.limits)
  const now = useNow()
  const { projectId } = orchestrator
  const { fastMode } = orchestrator.settings
  const nextReset = nearestWeeklyReset(
    workSessions(state, projectId),
    (id) => snapshotOf(limits, id) ?? null,
    now.getTime()
  )
  return (
    <ChoiceMenu
      label={t('orchestrator.fastMode.menu')}
      note={t('orchestrator.fastMode.menuLine')}
      choices={fastModeChoices(fastMode, nextReset)}
      value={fastModeChoice(fastMode)}
      onChoose={(choice) => run(window.moly.setOrchestratorFastMode(projectId, choice))}
      trigger={{
        className: `btn h-[22px] px-2 text-xs ${fastMode ? 'border-accent text-accent-ink' : ''}`,
        content: (
          <>
            <Bolt on={fastMode !== null} />
            {fastChipText(fastMode)}
          </>
        )
      }}
    />
  )
}

export function FastModeStatus({
  fastMode
}: {
  fastMode: FastMode | null
}): React.JSX.Element | null {
  if (fastMode === null) return null
  return (
    <p
      role="status"
      className="flex items-center gap-1.5 border-t border-line px-3.5 py-2 text-xs font-medium text-accent-ink"
    >
      <Bolt on />
      {fastStatusText(fastMode)}
    </p>
  )
}

// A window opened after the sessions started has not heard their options yet, so it asks.
export function FastTaskMark({
  sessionIds,
  settingOn
}: {
  sessionIds: string[]
  settingOn: boolean
}): React.JSX.Element | null {
  const options = useMoly(useShallow((store) => sessionIds.map((id) => store.options[id])))
  const unheard = useMoly(
    useShallow((store) => sessionIds.filter((id) => store.options[id] === undefined))
  )
  useEffect(() => {
    for (const id of unheard) loadOptions(id)
  }, [unheard])
  const mark = fastMark(options, settingOn)
  if (mark === null) return null
  return mark === 'fast' ? (
    <span className="flex items-center gap-1 text-xs text-accent-ink">
      <Bolt on />
      {t('orchestrator.fastMode.taskFast')}
    </span>
  ) : (
    <span className="text-xs text-muted">{t('orchestrator.fastMode.taskNoFast')}</span>
  )
}
