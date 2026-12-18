import { useState } from 'react'
import type { UndoMergeRef } from '../chat-lines'
import { errorMessage } from '../format'
import { useMoly } from '../store'
import { t } from '../strings/t'

// Undo this merge after the line of a merge still in main. When something landed in main after it,
// the author is asked before a commit takes it out.
export function UndoMerge({ projectId, taskId }: UndoMergeRef): React.JSX.Element {
  const target = useMoly(
    (store) =>
      store.orchestrators[projectId]?.tasks.find(({ id }) => id === taskId)?.merge?.target ?? ''
  )
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const undo = (revert: boolean): void => {
    setBusy(true)
    setFailure(null)
    window.moly
      .undoOrchestratorMerge(projectId, taskId, revert)
      .then((outcome) => setAsking(outcome === 'needs-revert'))
      .catch((error: unknown) => setFailure(errorMessage(error)))
      .finally(() => setBusy(false))
  }
  return (
    <>
      {asking ? (
        <div role="group" aria-label={t('orchestrator.undo.action')} className="mt-0.5">
          <p>{t('orchestrator.undo.revertAsk', { target })}</p>
          <div className="mt-1.5 flex gap-1.5">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => undo(true)}
            >
              {busy ? t('orchestrator.undo.undoing') : t('orchestrator.undo.revert')}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => setAsking(false)}
            >
              {t('orchestrator.undo.keep')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <span className="sep">{'·'}</span>
          <button type="button" className="link" disabled={busy} onClick={() => undo(false)}>
            {busy ? t('orchestrator.undo.undoing') : t('orchestrator.undo.action')}
          </button>
        </>
      )}
      {failure && (
        <p role="alert" className="mt-1 text-st-error">
          {failure}
        </p>
      )}
    </>
  )
}
