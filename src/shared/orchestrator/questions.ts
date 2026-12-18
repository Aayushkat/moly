import { heldGoalIds } from './hold'
import type {
  OrchestratorEvent,
  OrchestratorQuestion,
  OrchestratorSettings,
  OrchestratorState,
  QuietHours
} from './state'

export const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/

const MINUTE_MS = 60_000

// The given day's local time at a 'HH:MM' clock reading.
function onDay(day: Date, clock: string): Date {
  const [hours, minutes] = clock.split(':').map(Number)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes)
}

// The first moment after `at` that the clock reads `clock`.
function nextAt(at: Date, clock: string): Date {
  const today = onDay(at, clock)
  if (today > at) return today
  return onDay(new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1), clock)
}

function inQuietHours(at: Date, quiet: QuietHours): boolean {
  const from = onDay(at, quiet.from)
  const to = onDay(at, quiet.to)
  return from < to ? at >= from && at < to : at >= from || at < to
}

// When nobody answering a question asked at askedAt lets its agent take its suggestion: the set
// time counted only outside quiet hours. Null while questions wait for the author however long.
export function questionDeadline(
  askedAt: string,
  settings: Pick<OrchestratorSettings, 'decideQuestionsAfterMinutes' | 'quietHours'>
): Date | null {
  const { decideQuestionsAfterMinutes: minutes, quietHours: quiet } = settings
  if (minutes === null) return null
  let at = new Date(askedAt)
  let left = minutes * MINUTE_MS
  if (!quiet || quiet.from === quiet.to) return new Date(at.getTime() + left)
  for (;;) {
    if (inQuietHours(at, quiet)) at = nextAt(at, quiet.to)
    const quietStarts = nextAt(at, quiet.from)
    const awake = quietStarts.getTime() - at.getTime()
    if (left <= awake) return new Date(at.getTime() + left)
    left -= awake
    at = quietStarts
  }
}

// Questions of a task put aside, or of any task of a held goal, wait for it to go on; none runs out
// of time meanwhile.
function open(state: OrchestratorState): OrchestratorQuestion[] {
  const held = heldGoalIds(state)
  const aside = new Set(
    state.tasks
      .filter(({ status, goalId }) => status === 'put-aside' || held.has(goalId))
      .map(({ id }) => id)
  )
  return state.questions.filter(({ answer, taskId }) => answer === null && !aside.has(taskId))
}

// The open questions whose time ran out, oldest first.
export function dueQuestions(state: OrchestratorState, now: Date): OrchestratorQuestion[] {
  return open(state).filter((question) => {
    const deadline = questionDeadline(question.askedAt, state.settings)
    return deadline !== null && deadline <= now
  })
}

// The soonest any open question of these orchestrators runs out of time.
export function nextDeadline(states: readonly OrchestratorState[]): Date | null {
  let soonest: Date | null = null
  for (const state of states)
    for (const question of open(state)) {
      const deadline = questionDeadline(question.askedAt, state.settings)
      if (deadline && (!soonest || deadline < soonest)) soonest = deadline
    }
  return soonest
}

// The agent takes its suggestion or, having recommended no option, its own choice.
export function timeoutEvent(
  question: OrchestratorQuestion,
  ownChoice: string,
  at: string
): Extract<OrchestratorEvent, { type: 'question-answered' }> {
  return {
    type: 'question-answered',
    questionId: question.id,
    answer: question.suggested ?? ownChoice,
    by: 'timeout',
    at
  }
}

export function timerAnswer(state: OrchestratorState, taskId: string): string | null {
  return (
    state.questions.findLast(
      (question) => question.taskId === taskId && question.answer?.by === 'timeout'
    )?.answer?.text ?? null
  )
}

export function decidedByTimer(state: OrchestratorState, taskId: string): boolean {
  return timerAnswer(state, taskId) !== null
}
