import { escapeRegExp } from '../reg-exp'
import { goalKeys, goalTitle } from './goal-identity'
import { isClosedStatus, linearTicketOf, type LinearState } from './linear-work'
import type { GoalDrop, GoalDropReason, OrchestratorGoal, OrchestratorState } from './state'

// A goal still waiting for its first task to start: nothing of it is building, checked or merged.
function isQueuedGoal(state: OrchestratorState, goal: OrchestratorGoal): boolean {
  if (goal.finishedAt !== undefined || goal.dropped) return false
  return !state.tasks.some(
    ({ goalId, step, putAside }) =>
      goalId === goal.id && (step !== 'planning' || putAside === 'merge-undone')
  )
}

// The ticket id and wave number main's history may name a goal's work by. A ticket key only
// mentioned in a goal's words is not its work.
function goalLookupKeys(goal: OrchestratorGoal): string[] {
  const { ticket, wave } = goalKeys(goal.text, goal.source)
  return [ticket, wave].flatMap((key) => key ?? [])
}

function hasTaskAside(state: OrchestratorState, goal: OrchestratorGoal): boolean {
  return state.tasks.some(({ goalId, status }) => goalId === goal.id && status === 'put-aside')
}

// Goals that may be done elsewhere: those still waiting, and those with a task put aside.
function goalsToLookUp(state: OrchestratorState): OrchestratorGoal[] {
  return state.goals.filter((goal) => isQueuedGoal(state, goal) || hasTaskAside(state, goal))
}

export function lookupKeysToRead(state: OrchestratorState): string[] {
  return [...new Set(goalsToLookUp(state).flatMap(goalLookupKeys))]
}

export function ticketIdsToRead(state: OrchestratorState): string[] {
  return [...new Set(goalsToLookUp(state).flatMap((goal) => linearTicketOf(goal.source)?.id ?? []))]
}

// A merge of a branch that starts with the key, or a subject ending in "(KEY)": a commit that
// only mentions a ticket or a wave is not its work.
export function subjectNamesWork(subject: string, key: string): boolean {
  const name = escapeRegExp(key)
  const suffix = new RegExp(`\\(${name}\\)\\s*$`, 'i')
  const merged = new RegExp(
    `^Merge (?:remote-tracking )?branch '(?:[^']*/)?${name}(?![A-Za-z0-9])|^Merge pull request #\\d+ from \\S*?/${name}(?![A-Za-z0-9])`,
    'i'
  )
  return suffix.test(subject) || merged.test(subject)
}

// ticketStates: what Linear says of the tickets it was asked about; a ticket it says is open is
// never taken as done for work found in main, as a ticket built in parts has some of it there
// already. inMain: key to the commit that has its work.
function doneElsewhere(
  goal: OrchestratorGoal,
  finished: readonly OrchestratorGoal[],
  ticketStates: ReadonlyMap<string, LinearState>,
  inMain: ReadonlyMap<string, string>
): GoalDrop | null {
  const ticket = linearTicketOf(goal.source)
  const status = ticket ? ticketStates.get(ticket.id) : undefined
  if (status && isClosedStatus(status)) return { reason: 'ticket-closed', detail: status.name }
  if (status) return null
  const keys = goalLookupKeys(goal)
  const commit = keys.map((key) => inMain.get(key)).find((found) => found !== undefined)
  if (commit !== undefined) return { reason: 'in-main', detail: commit }
  const twin = finished.find((other) => goalLookupKeys(other).some((key) => keys.includes(key)))
  return twin ? { reason: 'in-main', detail: goalTitle(twin) } : null
}

const finishedOf = (state: OrchestratorState): OrchestratorGoal[] =>
  state.goals.filter(({ finishedAt }) => finishedAt !== undefined)

export function finishedQueuedGoals(
  state: OrchestratorState,
  ticketStates: ReadonlyMap<string, LinearState>,
  inMain: ReadonlyMap<string, string>
): Array<{ goalId: string } & GoalDrop> {
  const finished = finishedOf(state)
  return state.goals.flatMap((goal) => {
    if (!isQueuedGoal(state, goal) || goal.heldAt !== undefined) return []
    const drop = doneElsewhere(goal, finished, ticketStates, inMain)
    return drop ? [{ goalId: goal.id, ...drop }] : []
  })
}

// Put-aside tasks whose goal is done elsewhere, by the same rule as a waiting goal. Whether a task
// has work of its own is for git to say before any of them goes. A merge the author undid is never
// one: its commits stay in main's history behind the undo commit, so git would find none of its own.
// Nor is any task of a held goal: Moly never removes a held goal's work on its own.
export function leftoverCandidates(
  state: OrchestratorState,
  ticketStates: ReadonlyMap<string, LinearState>,
  inMain: ReadonlyMap<string, string>
): Array<{ taskId: string; reason: GoalDropReason }> {
  const finished = finishedOf(state)
  return state.tasks.flatMap((task) => {
    if (task.status !== 'put-aside' || task.putAside === 'merge-undone' || task.putAside === 'held')
      return []
    const goal = state.goals.find(({ id }) => id === task.goalId)
    if (goal?.heldAt !== undefined) return []
    const done = goal && doneElsewhere(goal, finished, ticketStates, inMain)
    return done ? [{ taskId: task.id, reason: done.reason }] : []
  })
}
