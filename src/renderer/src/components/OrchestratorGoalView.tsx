import { ChevronLeft } from 'lucide-react'
import type { OrchestratorGoal, OrchestratorState } from '../../../shared/orchestrator/state'
import { isWebUrl } from '../../../shared/web-url'
import { goalHeadline, taskWord } from '../orchestrator-rows'
import { goalProgress } from '../orchestrator-task-view'
import { run } from '../store'
import { t } from '../strings/t'
import { GoalBars, UrgentDot } from './OrchestratorPanelRows'
import { StatusGlyph } from './StatusGlyph'

export function OrchestratorGoalView({
  orchestrator,
  goal,
  onBack
}: {
  orchestrator: OrchestratorState
  goal: OrchestratorGoal
  onBack: () => void
}): React.JSX.Element {
  const { key, headline } = goalHeadline(goal)
  const tasks = orchestrator.tasks.filter(({ goalId }) => goalId === goal.id)
  const { source } = goal
  const ticket = source.kind === 'ticket' ? source.ticket : null
  const url = ticket?.provider === 'linear' && isWebUrl(ticket.url) ? ticket.url : null
  const progress = tasks[0] ? goalProgress(orchestrator, goal.id, tasks[0]) : null
  return (
    <article aria-label={headline} className="px-1 pt-1 pb-5">
      <button
        type="button"
        className="mb-2 flex items-center gap-1 text-xs text-muted hover:text-fg-2"
        onClick={onBack}
      >
        <ChevronLeft className="lucide size-3.5" aria-hidden="true" />
        {t('orchestrator.tasks')}
      </button>
      <h3 className="mb-2 text-[15px] leading-snug font-semibold break-words">{headline}</h3>
      {goal.plainSummary && (
        <p className="mb-2.5 text-[13px] break-words text-fg-2">{goal.plainSummary.details}</p>
      )}
      {(goal.urgent || progress) && (
        <p className="mb-3 flex items-center gap-2 text-xs text-muted">
          {goal.urgent && (
            <>
              <UrgentDot />
              <span>{t('orchestrator.goal.urgent')}</span>
            </>
          )}
          {progress && (
            <>
              <GoalBars bars={progress.bars} />
              <span className="tabular-nums">{progress.where}</span>
            </>
          )}
        </p>
      )}
      {ticket && (
        <p className="border-t border-line pt-2.5 text-xs break-words text-muted">
          <span className="num text-[11px] text-faint">{key}</span>
          {goal.plainSummary && (
            <>
              <br />
              {ticket.title}
            </>
          )}
          {url && (
            <>
              {' · '}
              <button
                type="button"
                className="link"
                onClick={() => run(window.moly.openExternal(url))}
              >
                {t('orchestrator.goal.openTicket')}
              </button>
            </>
          )}
        </p>
      )}
      {tasks.length > 0 && (
        <ul
          aria-label={t('orchestrator.goal.tasks')}
          className="mt-3 rounded-lg border border-line"
        >
          {tasks.map((task) => {
            const [word, glyph] = taskWord(task, orchestrator)
            return (
              <li
                key={task.id}
                aria-label={task.title}
                className="grid grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-2 border-t border-line px-2.5 py-2 text-[13px] first:border-t-0"
              >
                <StatusGlyph state={glyph} />
                <span className="break-words">{task.title}</span>
                <span className="text-xs text-muted">{t(`orchestrator.word.${word}`)}</span>
              </li>
            )
          })}
        </ul>
      )}
    </article>
  )
}
