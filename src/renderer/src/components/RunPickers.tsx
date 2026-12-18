import type { Run } from '../../../shared/orchestrator/builders'
import type { AgentKind, AgentOffer } from '../../../shared/types'
import { agentChoices, offeredChoices } from '../orchestrator-settings-view'
import { agentName } from '../format'
import { t } from '../strings/t'
import { ChoiceMenu } from './ChoiceMenu'

// The agent, model and effort of one row; another agent starts on its own default model and effort.
export function RunPickers({
  run,
  row,
  offer,
  inSpace,
  noFreeAccount,
  onRun
}: {
  run: Run
  row: string
  offer: AgentOffer | undefined
  inSpace: (agent: AgentKind) => boolean
  noFreeAccount: boolean
  onRun: (run: Run) => void
}): React.JSX.Element {
  const efforts = offeredChoices(
    offer?.efforts ?? [],
    run.effort,
    t('orchestrator.whoBuilds.defaultEffort')
  )
  return (
    <>
      <ChoiceMenu
        label={t('orchestrator.whoBuilds.agent', { row })}
        choices={agentChoices(inSpace)}
        value={run.agent}
        onChoose={(agent) => onRun({ agent, model: null, effort: null })}
      />
      <ChoiceMenu
        label={t('orchestrator.whoBuilds.model', { row })}
        choices={offeredChoices(
          offer?.models ?? [],
          run.model,
          t('orchestrator.whoBuilds.defaultModel')
        )}
        value={run.model}
        onChoose={(model) => onRun({ ...run, model })}
      />
      {efforts.length > 1 && (
        <ChoiceMenu
          label={t('orchestrator.whoBuilds.effort', { row })}
          choices={efforts}
          value={run.effort}
          onChoose={(effort) => onRun({ ...run, effort })}
        />
      )}
      {noFreeAccount && (
        <span className="text-xs text-muted">
          {t('orchestrator.whoBuilds.noFreeAccount', { agent: agentName(run.agent) })}
        </span>
      )}
    </>
  )
}
