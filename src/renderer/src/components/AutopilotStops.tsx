import { useState } from 'react'
import type { OrchestratorState, OrchestratorStop } from '../../../shared/orchestrator/state'
import { tasksAtStops } from '../board-orchestrators'
import { ageLabel, errorMessage } from '../format'
import { openOrchestratorTask, run } from '../store'
import { plural, t } from '../strings/t'
import { AskActions, AskBody, AskPlace, type CardPlace } from './AskParts'
import { StatusGlyph } from './StatusGlyph'

// What autopilot stopped for and waits on the author to decide, one card per task.
export function AutopilotStops({
  orchestrator
}: {
  orchestrator: OrchestratorState
}): React.JSX.Element | null {
  const open = orchestrator.stops.filter(({ resolution }) => !resolution)
  if (!open.length) return null
  const titles = new Map(orchestrator.tasks.map(({ id, title }) => [id, title]))
  const waiting = tasksAtStops(open)
  const now = new Date()
  return (
    <div className="mb-2 grid gap-2">
      {open.map((stop) => (
        <StopCard
          key={stop.id}
          projectId={orchestrator.projectId}
          stop={stop}
          title={titles.get(stop.taskId) ?? ''}
          waiting={waiting}
          now={now}
        />
      ))}
    </div>
  )
}

export function StopCard({
  projectId,
  stop,
  title,
  waiting,
  place,
  now
}: {
  projectId: string
  stop: OrchestratorStop
  title: string
  waiting: number
  place?: CardPlace
  now: Date
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const decide = (approved: boolean): void => {
    setBusy(true)
    setFailure(null)
    window.moly
      .resolveOrchestratorStop(projectId, stop.id, approved)
      .catch((error: unknown) => setFailure(errorMessage(error)))
      .finally(() => setBusy(false))
  }
  return (
    <article className="ask" aria-label={t('orchestrator.stopped.label', { title })}>
      <div className="flex min-w-0 items-center gap-2">
        <StatusGlyph state="waiting" />
        <b className="shrink-0 font-medium">{plural('orchestrator.stopped.title', waiting)}</b>
        <AskPlace place={place} title={title} />
        <span className="num ml-auto shrink-0 text-[11px] text-muted">
          {ageLabel(stop.raisedAt, now)}
        </span>
      </div>
      <AskBody>
        <p className="max-w-[68ch] text-fg-2">
          {stop.text} {t('orchestrator.stopped.never')}
        </p>
        <p className="mt-1 text-xs text-muted">{t('orchestrator.stopped.others')}</p>
      </AskBody>
      <AskActions>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => decide(true)}
        >
          {t(`orchestrator.stopped.approve.${stop.about}`)}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => run(openOrchestratorTask(projectId, stop.taskId))}
        >
          {t(`orchestrator.stopped.show.${stop.about}`)}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => decide(false)}
        >
          {t(`orchestrator.stopped.keep.${stop.about}`)}
        </button>
      </AskActions>
      {failure && (
        <p role="alert" className="mt-1.5 ml-[22px] text-xs text-st-error">
          {failure}
        </p>
      )}
    </article>
  )
}
