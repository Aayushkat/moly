import { useState } from 'react'
import { WORK_SOURCES, type OrchestratorState } from '../../../shared/orchestrator/state'
import { run } from '../store'
import { t } from '../strings/t'
import { Section } from './Section'
import { OptionRow } from './SettingRows'

export function TakesWorkFrom({
  projectId,
  settings
}: {
  projectId: string
  settings: OrchestratorState['settings']
}): React.JSX.Element {
  const [label, setLabel] = useState(settings.linearLabel)
  const saveLabel = (): void => {
    const next = label.trim()
    if (!next) setLabel(settings.linearLabel)
    else if (next !== settings.linearLabel)
      run(window.moly.setOrchestratorLinearLabel(projectId, next))
  }
  return (
    <Section title={t('orchestrator.takesWorkFrom.title')}>
      <div
        role="radiogroup"
        aria-label={t('orchestrator.takesWorkFrom.title')}
        className="grid w-full"
      >
        {WORK_SOURCES.map((source) => (
          <OptionRow
            key={source}
            checked={settings.takesWorkFrom === source}
            name={t(`orchestrator.takesWorkFrom.${source}`)}
            line={t(`orchestrator.takesWorkFrom.lines.${source}`)}
            onSelect={() => run(window.moly.setOrchestratorTakesWorkFrom(projectId, source))}
          />
        ))}
      </div>
      {settings.takesWorkFrom !== 'only-given' && (
        <label className="grid w-full gap-1 text-xs text-muted">
          {t('orchestrator.takesWorkFrom.linearLabel')}
          <input
            className="input"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            onBlur={saveLabel}
            onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
          />
        </label>
      )}
    </Section>
  )
}
