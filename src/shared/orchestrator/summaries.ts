import { plural, tEnglish, t } from '../../renderer/src/strings/t'
import { shorten } from '../latest-sentence'
import { landedAll } from './landing'
import { forgottenAside } from './put-aside'
import {
  NO_LEFTOVERS_REMOVED,
  type GoalSummary,
  type LessonProposal,
  type OrchestratorGoal,
  type OrchestratorState,
  type OrchestratorTask,
  type SinceKind,
  type SinceSummary
} from './state'

const MAX_LESSONS = 3
const END_OF_DAY_HOUR = 18
const QUOTED_MAX = 200
const MS_PER_MINUTE = 60_000

function tasksOf(state: OrchestratorState, goalId: string): OrchestratorTask[] {
  return state.tasks.filter((task) => task.goalId === goalId)
}

// The goals whose tasks are all merged and whose summary has not been given.
export function finishedGoals(state: OrchestratorState): OrchestratorGoal[] {
  return state.goals.filter((goal) => {
    if (goal.finishedAt || goal.dropped || goal.plan.state !== 'planned') return false
    const tasks = tasksOf(state, goal.id)
    return tasks.length > 0 && tasks.every(({ step }) => step === 'merged')
  })
}

function failedRounds(state: OrchestratorState, taskIds: ReadonlySet<string>): number {
  return state.log.filter(
    (event) => event.type === 'task-round-failed' && taskIds.has(event.taskId)
  ).length
}

function remarksFixed(tasks: readonly OrchestratorTask[]): number {
  return tasks.reduce((sum, { checkRemarksFixed = 0 }) => sum + checkRemarksFixed, 0)
}

export function goalSummary(
  state: OrchestratorState,
  goal: OrchestratorGoal,
  at: string
): GoalSummary {
  const tasks = tasksOf(state, goal.id)
  const ids = new Set(tasks.map(({ id }) => id))
  const answers = state.questions.flatMap(({ taskId, answer }) =>
    answer && ids.has(taskId) ? [answer.by] : []
  )
  return {
    tasks: tasks.length,
    landing: landedAll(tasks),
    minutes: Math.max(0, Math.round((Date.parse(at) - Date.parse(goal.addedAt)) / MS_PER_MINUTE)),
    answeredByAuthor: answers.filter((by) => by === 'author').length,
    decidedByAgent: answers.filter((by) => by === 'timeout').length,
    remarksFixed: remarksFixed(tasks) + failedRounds(state, ids)
  }
}

const quoted = (text: string): string => shorten(text, QUOTED_MAX)

// Up to three rules from what the author and the checks caught while the goal ran, most telling
// first: what the author refused, what the author chose over the suggestion, what the checks sent
// back. A rule the project already holds, kept or skipped, is not proposed again.
export function lessonProposals(
  state: OrchestratorState,
  goal: OrchestratorGoal,
  newId: () => string
): LessonProposal[] {
  const tasks = tasksOf(state, goal.id)
  const ids = new Set(tasks.map(({ id }) => id))
  const titleOf = (taskId: string): string => tasks.find(({ id }) => id === taskId)?.title ?? ''
  const proposals: Omit<LessonProposal, 'id'>[] = []

  for (const stop of state.stops.filter(
    (entry) => ids.has(entry.taskId) && entry.resolution?.approved === false
  ))
    proposals.push({
      text: t('orchestrator.lesson.refused.text', { what: quoted(stop.text) }),
      why: t('orchestrator.lesson.refused.why', { title: titleOf(stop.taskId) })
    })

  for (const question of state.questions) {
    if (!ids.has(question.taskId) || question.answer?.by !== 'author') continue
    if (question.answer.text === question.suggested) continue
    proposals.push({
      text: t('orchestrator.lesson.chose.text', {
        question: quoted(question.text),
        answer: quoted(question.answer.text)
      }),
      why: t('orchestrator.lesson.chose.why', { title: titleOf(question.taskId) })
    })
  }

  const checked = remarksFixed(tasks)
  if (checked > 0)
    proposals.push({
      text: t('orchestrator.lesson.checks.text'),
      why: plural('orchestrator.lesson.checks.why', checked)
    })

  const seen = new Set(state.lessons.map(({ text }) => text))
  const fresh = proposals.filter(({ text }) => !seen.has(text) && seen.add(text))
  return fresh.slice(0, MAX_LESSONS).map((proposal) => ({ id: newId(), ...proposal }))
}

// What agents of the project read, in the order the author kept it.
export function keptLessons(state: OrchestratorState): string[] {
  return state.lessons.filter(({ status }) => status === 'kept').map(({ text }) => text)
}

// The preamble lines for kept lessons; none when nothing is kept.
export function lessonRules(lessons: readonly string[]): string[] {
  if (lessons.length === 0) return []
  return [tEnglish('orchestrator.agent.lessons'), ...lessons.map((lesson) => `- ${lesson}`)]
}

const atHour = (day: Date, hour: number): Date =>
  new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour)

// Which summary is owed: the end of the day once it has passed since the last summary, and the
// first morning after it when the author opens the orchestrator.
export function sinceDue(state: OrchestratorState, now: Date, opened: boolean): SinceKind | null {
  const last = state.summarisedAt ?? state.log[0]?.at
  if (!last) return null
  const since = new Date(last)
  if (now >= atHour(now, END_OF_DAY_HOUR) && since < atHour(now, END_OF_DAY_HOUR)) return 'evening'
  if (opened && since < atHour(now, 0) && now < atHour(now, END_OF_DAY_HOUR)) return 'morning'
  return null
}

// What happened since the last summary; null when nothing did, so a quiet stretch says nothing.
export function sinceSummary(state: OrchestratorState, now: Date): SinceSummary | null {
  const since = state.summarisedAt ?? ''
  const events = state.log.filter((event) => event.at > since)
  const tasks = new Map(state.tasks.map((task) => [task.id, task]))
  const mergedTasks = events.flatMap((event) => {
    const task =
      (event.type === 'task-step-reached' && event.step === 'merged') ||
      event.type === 'task-found-merged'
        ? tasks.get(event.taskId)
        : undefined
    return task ? [task] : []
  })
  const merged = mergedTasks.map(({ title }) => title)
  const stuck = [
    ...new Set(
      events.flatMap((event) => {
        const task = event.type === 'task-stuck' ? tasks.get(event.taskId) : undefined
        return task?.status === 'stuck' ? [task.title] : []
      })
    )
  ]
  const decidedByAgent = events.filter(
    (event) => event.type === 'question-answered' && event.by === 'timeout'
  ).length
  const goalsFinished = events.filter((event) => event.type === 'goal-finished').length
  const asideForgotten = forgottenAside(state, now).length
  const leftoversRemoved = { ...NO_LEFTOVERS_REMOVED }
  for (const event of events)
    if (event.type === 'leftovers-removed') leftoversRemoved[event.reason] += event.tasks.length
  const removed = Object.values(leftoversRemoved).reduce((sum, count) => sum + count, 0)
  if (
    merged.length + stuck.length + decidedByAgent + goalsFinished + asideForgotten + removed ===
    0
  )
    return null
  const open = state.tasks.filter(({ step, status }) => step !== 'merged' && status !== 'put-aside')
  return {
    merged,
    landing: landedAll(mergedTasks),
    stuck,
    decidedByAgent,
    goalsFinished,
    needYou:
      open.filter(
        ({ step, status }) => step === 'ready' || status === 'needs-you' || status === 'stuck'
      ).length + state.goals.filter(({ plan }) => plan.state === 'proposed').length,
    working: open.filter(
      ({ step, status }) => (step === 'building' || step === 'checking') && status === 'running'
    ).length,
    asideForgotten,
    leftoversRemoved
  }
}
