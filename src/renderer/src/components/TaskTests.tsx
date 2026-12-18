import {
  TEST_COMMAND_PLACES,
  TESTS_PER_TASK,
  type OrchestratorSettings,
  type OrchestratorSettingsChange
} from '../../../shared/orchestrator/state'
import { t } from '../strings/t'
import { CommandField } from './CommandField'
import { Section } from './Section'
import { OptionRow } from './SettingRows'
import { useLoaded } from './skills/hooks'

export function TaskTests({
  projectId,
  settings,
  change
}: {
  projectId: string
  settings: OrchestratorSettings
  change: (next: OrchestratorSettingsChange) => void
}): React.JSX.Element {
  const detected = useLoaded(
    () => window.moly.readTaskTestCommands(projectId),
    [projectId],
    'orchestrator.tests.detectFailed'
  )
  return (
    <Section title={t('orchestrator.tests.title')}>
      <div role="radiogroup" aria-label={t('orchestrator.tests.perTask')} className="grid w-full">
        {TESTS_PER_TASK.map((choice) => (
          <OptionRow
            key={choice}
            checked={settings.testsPerTask === choice}
            name={t(`orchestrator.tests.${choice}`)}
            line={t(`orchestrator.tests.lines.${choice}`)}
            onSelect={() => change({ testsPerTask: choice })}
          />
        ))}
      </div>
      <CommandField
        label={t('orchestrator.tests.oneTask')}
        line={t('orchestrator.tests.oneTaskLine', TEST_COMMAND_PLACES)}
        saved={settings.taskTestCommand}
        placeholder={
          detected.value === null
            ? ''
            : detected.value.length
              ? detected.value.join(' · ')
              : t('orchestrator.tests.nothingDetected')
        }
        onSave={(taskTestCommand) => change({ taskTestCommand })}
      />
      {detected.error && (
        <p role="alert" className="text-xs text-st-error">
          {detected.error}
        </p>
      )}
    </Section>
  )
}
