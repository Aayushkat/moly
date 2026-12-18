import { useState } from 'react'
import { boardHasWork, type OrchestratorState } from '../../../shared/orchestrator/state'
import { errorMessage } from '../format'
import { t } from '../strings/t'

// Shown while an orchestrator's unreadable saved board waits for the author to restore it or
// keep the empty one.
export function OrchestratorSetAside({
  orchestrator
}: {
  orchestrator: OrchestratorState
}): React.JSX.Element | null {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const { setAside } = orchestrator
  if (!setAside) return null
  const busyBoard = boardHasWork(orchestrator)
  const choose = (choice: Promise<void>): void => {
    setBusy(true)
    setFailure(null)
    choice.catch((error: unknown) => setFailure(errorMessage(error))).finally(() => setBusy(false))
  }
  return (
    <article className="ask" aria-label={t('orchestrator.setAside.title')}>
      <b className="font-medium">{t('orchestrator.setAside.title')}</b>
      <p className="max-w-[68ch] break-words text-fg-2">
        {t('orchestrator.setAside.body', { reason: setAside.reason, path: setAside.path })}
      </p>
      {busyBoard && <p className="text-xs text-muted">{t('orchestrator.setAside.busy')}</p>}
      <div className="mt-1.5 flex gap-1.5">
        <button
          type="button"
          className="btn"
          disabled={busy || busyBoard}
          onClick={() => choose(window.moly.restoreOrchestrator(orchestrator.projectId))}
        >
          {t('orchestrator.setAside.restore')}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => choose(window.moly.startOrchestratorOver(orchestrator.projectId))}
        >
          {t('orchestrator.setAside.startOver')}
        </button>
      </div>
      {failure && (
        <p role="alert" className="mt-1.5 text-xs text-st-error">
          {failure}
        </p>
      )}
    </article>
  )
}
