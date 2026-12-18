import type { OrchestratorState } from '../../../shared/orchestrator/state'
import { t } from '../strings/t'

// Shown while the saved board comes from a newer Moly Lab, which this one leaves untouched.
export function OrchestratorReadOnly({
  orchestrator
}: {
  orchestrator: OrchestratorState
}): React.JSX.Element | null {
  if (!orchestrator.readOnly) return null
  return (
    <article className="ask" aria-label={t('orchestrator.readOnly.title')}>
      <b className="font-medium">{t('orchestrator.readOnly.title')}</b>
      <p className="max-w-[68ch] break-words text-fg-2">{t('errors.orchestrator.olderThanData')}</p>
    </article>
  )
}
