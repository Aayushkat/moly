import { useState } from 'react'
import type {
  Lesson,
  OrchestratorGoal,
  OrchestratorState
} from '../../../shared/orchestrator/state'
import { errorMessage } from '../format'
import { goalTitle } from '../../../shared/orchestrator/goal-identity'
import { t } from '../strings/t'
import { AskBody } from './AskParts'
import { StatusGlyph } from './StatusGlyph'

// What finished goals taught, waiting for the author to keep or skip each lesson.
export function LessonCards({
  orchestrator
}: {
  orchestrator: OrchestratorState
}): React.JSX.Element | null {
  const cards = orchestrator.goals.flatMap((goal) => {
    const lessons = orchestrator.lessons.filter(
      (lesson) => lesson.goalId === goal.id && lesson.status === 'proposed'
    )
    return lessons.length > 0 ? [{ goal, lessons }] : []
  })
  if (cards.length === 0) return null
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2 pt-2">
      {cards.map(({ goal, lessons }) => (
        <LessonCard
          key={goal.id}
          projectId={orchestrator.projectId}
          goal={goal}
          lessons={lessons}
        />
      ))}
    </div>
  )
}

function LessonCard({
  projectId,
  goal,
  lessons
}: {
  projectId: string
  goal: OrchestratorGoal
  lessons: Lesson[]
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const title = goalTitle(goal)
  const decide = (lesson: Lesson, kept: boolean): void => {
    setBusy(true)
    setFailure(null)
    window.moly
      .decideOrchestratorLesson(projectId, lesson.id, kept)
      .catch((error: unknown) => setFailure(errorMessage(error)))
      .finally(() => setBusy(false))
  }
  return (
    <article className="ask" aria-label={t('orchestrator.lesson.label', { goal: title })}>
      <div className="flex min-w-0 items-center gap-2">
        <StatusGlyph state="done" />
        <b className="min-w-0 truncate font-medium">
          {t('orchestrator.lesson.title', { goal: title })}
        </b>
      </div>
      <AskBody>
        <ul className="grid gap-2.5">
          {lessons.map((lesson) => (
            <li key={lesson.id} className="min-w-0">
              <p className="max-w-[68ch] break-words text-fg-2">{lesson.text}</p>
              <p className="break-words text-xs text-muted">{lesson.why}</p>
              <div className="mt-1.5 flex gap-1.5">
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  aria-label={t('orchestrator.lesson.keepLabel', { text: lesson.text })}
                  onClick={() => decide(lesson, true)}
                >
                  {t('orchestrator.lesson.keep')}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  aria-label={t('orchestrator.lesson.skipLabel', { text: lesson.text })}
                  onClick={() => decide(lesson, false)}
                >
                  {t('orchestrator.lesson.skip')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      </AskBody>
      {failure && (
        <p role="alert" className="mt-1.5 ml-[22px] text-xs text-st-error">
          {failure}
        </p>
      )}
    </article>
  )
}
