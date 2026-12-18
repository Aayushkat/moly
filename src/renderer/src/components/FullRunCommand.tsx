import type {
  OrchestratorSettings,
  OrchestratorSettingsChange
} from '../../../shared/orchestrator/state'
import { t } from '../strings/t'
import { CommandField } from './CommandField'
import { useLoaded } from './skills/hooks'

export function FullRunCommand({
  projectId,
  settings,
  change
}: {
  projectId: string
  settings: OrchestratorSettings
  change: (next: OrchestratorSettingsChange) => void
}): React.JSX.Element {
  const detected = useLoaded(
    () => window.moly.readFullRunSteps(projectId),
    [projectId],
    'orchestrator.checks.fullRunDetectFailed'
  )
  return (
    <>
      <CommandField
        label={t('orchestrator.checks.fullRunCommand')}
        line={t('orchestrator.checks.fullRunCommandLine')}
        saved={settings.fullRunCommand}
        placeholder={
          detected.value === null
            ? ''
            : detected.value.length
              ? detected.value.join(' · ')
              : t('orchestrator.checks.fullRunNothingDetected')
        }
        onSave={(fullRunCommand) => change({ fullRunCommand })}
      />
      {detected.error && (
        <p role="alert" className="text-xs text-st-error">
          {detected.error}
        </p>
      )}
    </>
  )
}
