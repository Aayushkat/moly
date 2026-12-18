import { t } from '../../renderer/src/strings/t'
import { plainText, shorten } from '../latest-sentence'
import type { OrchestratorGoal } from './state'
import { splitLines } from '../lines'

export const MAX_GOAL_CHARS = 20_000
export const MAX_TITLE_CHARS = 120

// The title on one line leads, the details follow.
export function goalText(title: string, details: string): string {
  const head = title.replace(/\s+/g, ' ').trim()
  const body = details.trim()
  return head && body ? `${head}\n\n${body}` : head || body
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

// A reply given to the orchestrator: its first plain line titles the goal and the rest of the
// reply follows as details. A title cut short keeps the whole reply as details.
export function replyGoal(reply: string): { title: string; details: string } {
  const first = oneLine(splitLines(plainText(reply)).find((line) => line.trim() !== '') ?? '')
  const title = shorten(first, MAX_TITLE_CHARS)
  const lines = splitLines(reply)
  const titleLine =
    first !== '' && title === first
      ? lines.findIndex((line) => oneLine(plainText(line)) === first)
      : -1
  const rest = titleLine === -1 ? lines : lines.filter((_, index) => index !== titleLine)
  return { title, details: rest.join('\n').trim() }
}

export function droppedWords({ reason, detail }: NonNullable<OrchestratorGoal['dropped']>): string {
  return t(`orchestrator.dropped.${reason}`, { detail })
}
