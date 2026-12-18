import type {
  OrchestratorSettings,
  OrchestratorSettingsChange
} from '../../../shared/orchestrator/state'
import { t } from '../strings/t'
import { CommandField } from './CommandField'
import { Section } from './Section'
import { useLoaded } from './skills/hooks'

export function SetupCommand({
  projectId,
  settings,
  change
}: {
  projectId: string
  settings: OrchestratorSettings
  change: (next: OrchestratorSettingsChange) => void
}): React.JSX.Element {
  // Wrapped: a project without a lockfile reads as null, which useLoaded keeps for still loading.
  const detected = useLoaded(
    async () => ({ command: await window.moly.readSetupCommand(projectId) }),
    [projectId],
    'orchestrator.setup.detectFailed'
  )
  return (
    <Section title={t('orchestrator.setup.title')}>
      <CommandField
        label={t('orchestrator.setup.command')}
        line={t('orchestrator.setup.commandLine')}
        saved={settings.setupCommand}
        placeholder={
          detected.value === null
            ? ''
            : (detected.value.command ?? t('orchestrator.setup.nothingDetected'))
        }
        onSave={(setupCommand) => change({ setupCommand })}
      />
      {detected.error && (
        <p role="alert" className="text-xs text-st-error">
          {detected.error}
        </p>
      )}
    </Section>
  )
}
