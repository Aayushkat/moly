import type { GoalSource, OrchestratorGoal } from './state'
import { splitLines } from '../lines'

type GoalStateWord =
  Exclude<OrchestratorGoal['plan']['state'], 'planned'> | 'building' | 'finished' | 'dropped'

// Only a ticket key on a title line, matched against goals that came from that ticket: a word such
// as UTF-8 looks like a key, but no ticket on the board has it as its id.
const TICKET_KEY = /\b[A-Z][A-Z0-9]*-\d+\b/
const WAVE = /\bW\d+\b/

// Only the title line names a goal: a body may quote other tickets or waves as references.
export const titleLine = (text: string): string =>
  splitLines(text).find((line) => line.trim()) ?? ''

export function goalName(goal: Pick<OrchestratorGoal, 'text' | 'source'>): {
  key: string | null
  title: string
} {
  const { source } = goal
  return source.kind === 'ticket'
    ? { key: source.ticket.id, title: source.ticket.title }
    : { key: null, title: titleLine(goal.text) }
}

export function goalTitle(goal: Pick<OrchestratorGoal, 'text' | 'source'>): string {
  const { key, title } = goalName(goal)
  return key === null ? title : `${key} ${title}`
}

export function goalKeys(
  text: string,
  source?: GoalSource
): { ticket: string | null; mentioned: string | null; wave: string | null } {
  const title = titleLine(text)
  // A ticket goal's text drops the wave its ticket title leads with.
  const ticketTitle = source?.kind === 'ticket' ? source.ticket.title : ''
  return {
    ticket: source?.kind === 'ticket' ? source.ticket.id : null,
    mentioned: TICKET_KEY.exec(title)?.[0] ?? null,
    wave: (WAVE.exec(title) ?? WAVE.exec(ticketTitle))?.[0] ?? null
  }
}

function stateOf(goal: OrchestratorGoal): GoalStateWord {
  if (goal.finishedAt !== undefined) return 'finished'
  if (goal.dropped) return 'dropped'
  return goal.plan.state === 'planned' ? 'building' : goal.plan.state
}

// Any goal on the board, open or finished, with the same ticket or wave as the new one.
export function duplicateOf(
  goals: readonly OrchestratorGoal[],
  input: { text: string; source?: GoalSource }
): { goal: OrchestratorGoal; state: GoalStateWord } | null {
  const keys = goalKeys(input.text, input.source)
  const goal = goals.find((goal) => {
    const its = goalKeys(goal.text, goal.source)
    const sameTicket =
      (keys.ticket !== null && (its.ticket === keys.ticket || its.mentioned === keys.ticket)) ||
      (its.ticket !== null && keys.mentioned === its.ticket)
    return sameTicket || (keys.wave !== null && its.wave === keys.wave)
  })
  return goal ? { goal, state: stateOf(goal) } : null
}
