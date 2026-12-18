import type { TicketRef } from '../types'
import { freeSlots } from './queue'
import type { GoalSource, OrchestratorState } from './state'

export interface LinearState {
  name: string
  type: string
}

export interface LinearChild {
  id: string
  title: string
  url: string
  status: LinearState
}

export interface LinearIssue extends LinearChild {
  children: LinearChild[]
}

export const isClosedStatus = ({ type }: LinearState): boolean =>
  type === 'completed' || type === 'canceled'

export type LinearStage = 'building' | 'ready' | 'merged'

const WAVE = /^W\d+\s*·\s*(?=\S)/

// A tracker title without the wave prefix it may start with: "W12 · Footer" is "Footer".
export function withoutWave(title: string): string {
  return title.replace(WAVE, '')
}

// How many goals can be taken now: as many as there are slots that no planned task, and no goal
// being planned or waiting for Approve, is already waiting for. Nothing when the orchestrator
// takes only what it is given.
export function takeLimit(state: OrchestratorState, autoCeiling: number): number {
  if (state.settings.takesWorkFrom === 'only-given') return 0
  const waiting =
    state.tasks.filter((task) => task.step === 'planning' && task.status === 'queued').length +
    state.goals.filter(({ plan }) => plan.state === 'planning' || plan.state === 'proposed').length
  return Math.max(0, freeSlots(state, autoCeiling) - waiting)
}

const TAKEABLE = new Set(['triage', 'backlog', 'unstarted'])

export function linearTicketOf(source: GoalSource): TicketRef | null {
  return source.kind === 'ticket' && source.ticket.provider === 'linear' ? source.ticket : null
}

export function takenTicketIds(state: OrchestratorState): Set<string> {
  return new Set([
    ...state.cancelledTickets,
    ...state.goals.flatMap(({ source }) => linearTicketOf(source)?.id ?? [])
  ])
}

// The tickets to turn into goals now: a labelled issue, or the open children of a labelled epic
// (the epic itself is only a heading). A ticket is taken once, and only one that nobody has started.
export function linearTickets(
  issues: readonly LinearIssue[],
  taken: ReadonlySet<string>
): TicketRef[] {
  const seen = new Set(taken)
  const picked: TicketRef[] = []
  const consider = (issue: LinearChild): void => {
    if (!TAKEABLE.has(issue.status.type) || seen.has(issue.id)) return
    seen.add(issue.id)
    picked.push({ provider: 'linear', id: issue.id, title: issue.title, url: issue.url })
  }
  for (const issue of issues)
    (issue.children.length > 0 ? issue.children : [issue]).forEach(consider)
  return picked
}

// The status a ticket moves to when its task reaches a stage, among the team's statuses; null when
// the team has none that fits, so the ticket stays as it is.
export function statusFor<S extends LinearState>(
  stage: LinearStage,
  states: readonly S[]
): S | null {
  const named = (name: string, type: string): S | undefined =>
    states.find((state) => state.name.toLowerCase() === name && state.type === type)
  const ofType = (type: string): S | undefined => states.find((state) => state.type === type)
  switch (stage) {
    case 'building':
      return named('in progress', 'started') ?? ofType('started') ?? null
    case 'ready':
      return named('in review', 'started') ?? null
    case 'merged':
      return named('done', 'completed') ?? ofType('completed') ?? null
  }
}
