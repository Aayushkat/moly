import { pauseOffscreen } from '../offscreen-motion'
import { useState } from 'react'
import { FileMinus, Workflow } from 'lucide-react'
import type { AppState } from '../../../shared/types'
import type { LedGroup, LedNeed, LedRow } from '../board-orchestrators'
import { ageLabel, agentName, errorMessage } from '../format'
import { goalName } from '../../../shared/orchestrator/goal-identity'
import { openOrchestrator, openOrchestratorTask, run, select, useMoly } from '../store'
import { plural, t } from '../strings/t'
import { useAccept } from '../hooks'
import { FilesInTheWayChoice } from './AcceptInTheWay'
import { AgentLogo } from './AgentLogo'
import { AskActions, AskBody, AskPlace, type CardPlace } from './AskParts'
import { StopCard } from './AutopilotStops'
import { QuestionCard } from './OrchestratorQuestion'
import { StuckCard } from './OrchestratorTasks'
import { SpaceTag } from './SpaceTag'
import { StatusGlyph } from './StatusGlyph'

// One of what orchestrators wait on the author for, as its own card.
export function LedNeedCard({
  need,
  state,
  filtered,
  now
}: {
  need: LedNeed
  state: AppState
  filtered: boolean
  now: Date
}): React.JSX.Element | null {
  const settings = useMoly((store) => store.orchestrators[need.projectId]?.settings)
  const place: CardPlace = { project: need.project, space: filtered ? null : need.space }
  switch (need.kind) {
    case 'question':
      return settings ? (
        <QuestionCard
          projectId={need.projectId}
          question={need.question}
          task={need.task}
          builder={need.builder}
          settings={settings}
          place={place}
          now={now}
        />
      ) : null
    case 'stop':
      return (
        <StopCard
          projectId={need.projectId}
          stop={need.stop}
          title={need.title}
          waiting={need.waiting}
          place={place}
          now={now}
        />
      )
    case 'stuck':
      return <StuckCard state={state} projectId={need.projectId} task={need.task} place={place} />
    case 'plan':
      return <PlanReadyCard need={need} place={place} now={now} />
    case 'decided':
      return <DecidedCard need={need} place={place} now={now} />
    case 'no-change':
      return <NoChangeCard need={need} place={place} now={now} />
    case 'put-aside':
      return <PutAsideCard need={need} place={place} now={now} />
  }
}

function DecidedCard({
  need,
  place,
  now
}: {
  need: Extract<LedNeed, { kind: 'decided' }>
  place: CardPlace
  now: Date
}): React.JSX.Element {
  const acceptance = useAccept(need.projectId, need.task.id)
  return (
    <article className="ask" aria-label={need.task.title}>
      <div className="flex min-w-0 items-center gap-2">
        <StatusGlyph state="waiting" />
        <b className="shrink-0 font-medium">{t('orchestrator.word.needsYou')}</b>
        <AskPlace place={place} title={need.task.title} />
        <span className="num ml-auto shrink-0 text-[11px] text-muted">
          {need.since && ageLabel(need.since, now)}
        </span>
      </div>
      <AskBody>
        <p className="max-w-[68ch] text-fg-2">{t('orchestrator.question.decidedLine')}</p>
      </AskBody>
      <AskActions>
        <button
          type="button"
          className="btn btn-primary"
          disabled={acceptance.accepting}
          onClick={() => acceptance.accept()}
        >
          {acceptance.accepting ? t('orchestrator.accepting') : t('orchestrator.accept')}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => run(openOrchestratorTask(need.projectId, need.task.id))}
        >
          {t('orchestrator.strip.open')}
        </button>
      </AskActions>
      <FilesInTheWayChoice acceptance={acceptance} className="mt-1.5 ml-[22px] text-xs" />
      {acceptance.failure && (
        <p role="alert" className="mt-1.5 ml-[22px] text-xs text-st-error">
          {acceptance.failure}
        </p>
      )}
    </article>
  )
}

function NoChangeCard({
  need,
  place,
  now
}: {
  need: Extract<LedNeed, { kind: 'no-change' }>
  place: CardPlace
  now: Date
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const { title } = need.task
  const act = (action: (projectId: string, taskId: string) => Promise<void>): void => {
    setBusy(true)
    setFailure(null)
    action(need.projectId, need.task.id)
      .catch((error: unknown) => setFailure(errorMessage(error)))
      .finally(() => setBusy(false))
  }
  return (
    <article className="ask" aria-label={t('orchestrator.noChange.label', { title })}>
      <div className="flex min-w-0 items-center gap-2">
        <StatusGlyph state="waiting" />
        <FileMinus className="lucide size-3.5 shrink-0 text-muted" aria-hidden="true" />
        <b className="shrink-0 font-medium">{t('orchestrator.noChange.title')}</b>
        <AskPlace place={place} title={title} />
        <span className="num ml-auto shrink-0 text-[11px] text-muted">
          {ageLabel(need.since, now)}
        </span>
      </div>
      <AskBody>
        <p className="max-w-[68ch] text-fg-2">
          {t('orchestrator.noChange.line', { title, reason: need.reason })}
        </p>
      </AskBody>
      <AskActions>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => act(window.moly.closeUnchangedOrchestratorTask)}
        >
          {t('orchestrator.noChange.close')}
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => act(window.moly.sendBackUnchangedOrchestratorTask)}
        >
          {t('orchestrator.noChange.sendBack')}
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

function PutAsideCard({
  need,
  place,
  now
}: {
  need: Extract<LedNeed, { kind: 'put-aside' }>
  place: CardPlace
  now: Date
}): React.JSX.Element {
  const { title } = need.task
  return (
    <article className="ask" aria-label={t('orchestrator.putAside.label', { title })}>
      <div className="flex min-w-0 items-center gap-2">
        <StatusGlyph state="waiting" />
        <b className="shrink-0 font-medium">{t('orchestrator.putAside.title')}</b>
        <AskPlace place={place} title={title} />
        <span className="num ml-auto shrink-0 text-[11px] text-muted">
          {need.since && ageLabel(need.since, now)}
        </span>
      </div>
      <AskBody>
        <p className="max-w-[68ch] text-fg-2">
          {t('orchestrator.putAside.body', {
            reason: t(`orchestrator.stall.reason.${need.reason}`)
          })}
        </p>
        <p className="mt-1 text-xs text-muted">{t('orchestrator.stuck.others')}</p>
      </AskBody>
      <AskActions>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => run(openOrchestrator(need.projectId))}
        >
          {t('orchestrator.putAside.open')}
        </button>
      </AskActions>
    </article>
  )
}

function PlanReadyCard({
  need,
  place,
  now
}: {
  need: Extract<LedNeed, { kind: 'plan' }>
  place: CardPlace
  now: Date
}): React.JSX.Element {
  const { title } = goalName(need.goal)
  const held = need.goal.plan.state === 'proposed' && need.goal.plan.held !== undefined
  return (
    <article className="ask" aria-label={t('orchestrator.planReady.label', { goal: title })}>
      <div className="flex min-w-0 items-center gap-2">
        <StatusGlyph state="waiting" />
        <Workflow className="lucide size-3.5 shrink-0 text-muted" aria-hidden="true" />
        <b className="shrink-0 font-medium">{t('orchestrator.planReady.title')}</b>
        <AskPlace place={place} title={title} />
        <span className="num ml-auto shrink-0 text-[11px] text-muted">
          {need.since && ageLabel(need.since, now)}
        </span>
      </div>
      <AskBody>
        <p className="max-w-[68ch] text-fg-2">
          {plural('orchestrator.planReady.body', need.tasks)}
        </p>
        {held && <p className="mt-1 text-xs text-muted">{t('orchestrator.planReady.held')}</p>}
      </AskBody>
      <AskActions>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => run(openOrchestrator(need.projectId))}
        >
          {t('orchestrator.planReady.review')}
        </button>
      </AskActions>
    </article>
  )
}

// Each orchestrator's tasks at work, one row each; a row opens the task's worktree.
export function LedRunning({
  group,
  filtered
}: {
  group: LedGroup
  filtered: boolean
}): React.JSX.Element {
  return (
    <section aria-label={group.title} className="mt-3.5 first-of-type:mt-0">
      <h4 className="mb-0.5 flex h-7 items-center gap-2 border-b border-line font-semibold text-fg-2">
        <Workflow className="lucide size-3.5 shrink-0 text-muted" aria-hidden="true" />
        <button
          type="button"
          className="min-w-0 truncate text-left hover:underline"
          title={t('orchestrator.board.open', { project: group.project })}
          onClick={() => run(openOrchestrator(group.projectId))}
        >
          {group.title}
        </button>
        {!filtered && (
          <span className="ml-auto shrink-0 font-normal">
            <SpaceTag always space={group.space} />
          </span>
        )}
      </h4>
      <ul>
        {group.rows.map((row) => (
          <LedRunningRow key={row.taskId} row={row} />
        ))}
      </ul>
    </section>
  )
}

function LedRunningRow({ row }: { row: LedRow }): React.JSX.Element {
  const { builder } = row
  return (
    <li className="row -mx-2 grid h-[34px] grid-cols-[14px_14px_minmax(0,1fr)_minmax(0,1.4fr)] items-center gap-x-2.5 rounded-md px-2">
      <StatusGlyph state={row.glyph} />
      {builder ? <AgentLogo agent={builder.agent} /> : <span />}
      <span className="truncate font-medium" title={row.title}>
        {row.title}
      </span>
      <span
        ref={row.glyph === 'running' ? pauseOffscreen : undefined}
        className={`truncate text-xs ${row.glyph === 'paused' ? 'text-st-paused' : 'text-muted'} ${row.glyph === 'running' ? 'caret' : ''}`}
        title={row.reason ? `${row.line} · ${row.reason}` : row.line}
      >
        {row.line}
        {row.reason && (
          <>
            <span className="sep">·</span>
            {row.reason}
          </>
        )}
      </span>
      {builder && (
        <button
          type="button"
          className="row-open rounded-md"
          aria-label={t('board.openSession', { agent: agentName(builder.agent) })}
          onClick={() => select(builder.sessionId)}
        />
      )}
    </li>
  )
}
