import {
  GOAL_DROP_REASONS,
  type GoalSummary,
  type SinceKind,
  type SinceSummary
} from '../../shared/orchestrator/state'
import { whereWords } from '../../shared/orchestrator/landing'
import { FORGOTTEN_AFTER_DAYS } from '../../shared/orchestrator/put-aside'
import { minutesLabel } from './format'
import { plural, t } from './strings/t'

const TITLES_SHOWN = 3

export function titleList(titles: readonly string[]): string {
  const shown = titles.slice(0, TITLES_SHOWN).join(', ')
  const rest = titles.length - TITLES_SHOWN
  return rest > 0 ? t('orchestrator.story.since.more', { titles: shown, count: rest }) : shown
}

// The sentences a finished goal gets in the conversation: what it came to, and the part the author
// and the agents each played.
export function goalDoneText(goal: string, summary: GoalSummary): string {
  const sentences = [
    t('orchestrator.story.goalDone.lead', {
      where: whereWords(summary.landing),
      goal,
      tasks: plural('orchestrator.story.goalDone.tasks', summary.tasks),
      time: minutesLabel(Math.max(1, summary.minutes))
    })
  ]
  if (summary.answeredByAuthor > 0)
    sentences.push(plural('orchestrator.story.goalDone.answered', summary.answeredByAuthor))
  if (summary.decidedByAgent > 0)
    sentences.push(plural('orchestrator.story.decided', summary.decidedByAgent))
  if (summary.remarksFixed > 0)
    sentences.push(plural('orchestrator.story.goalDone.fixed', summary.remarksFixed))
  return sentences.join(' ')
}

// What happened since the last summary, at the end of the day or on the first open of the morning.
export function sinceText(kind: SinceKind, summary: SinceSummary): string {
  const sentences = [t(`orchestrator.story.since.${kind}`)]
  if (summary.merged.length > 0)
    sentences.push(
      plural('orchestrator.story.since.merged', summary.merged.length, {
        where: whereWords(summary.landing),
        titles: titleList(summary.merged)
      })
    )
  if (summary.goalsFinished > 0)
    sentences.push(plural('orchestrator.story.since.goals', summary.goalsFinished))
  if (summary.stuck.length > 0)
    sentences.push(t('orchestrator.story.since.stuck', { titles: titleList(summary.stuck) }))
  if (summary.decidedByAgent > 0)
    sentences.push(plural('orchestrator.story.decided', summary.decidedByAgent))
  if (summary.needYou > 0)
    sentences.push(plural('orchestrator.story.since.needYou', summary.needYou))
  if (summary.working > 0)
    sentences.push(plural('orchestrator.story.since.working', summary.working))
  for (const reason of GOAL_DROP_REASONS)
    if (summary.leftoversRemoved[reason] > 0)
      sentences.push(
        plural(
          `orchestrator.story.since.leftoversRemoved.${reason}`,
          summary.leftoversRemoved[reason]
        )
      )
  if (summary.asideForgotten > 0)
    sentences.push(
      plural('orchestrator.story.since.asideForgotten', summary.asideForgotten, {
        days: FORGOTTEN_AFTER_DAYS
      })
    )
  return sentences.join(' ')
}
