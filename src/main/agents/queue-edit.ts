import type { PendingPrompt, PromptDisplay, TurnOrigin } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'

export function queuedPrompt(
  prompts: PendingPrompt[],
  sessionId: string,
  id: string,
  origins: readonly TurnOrigin[] = ['user']
): PendingPrompt {
  const prompt = prompts.find((item) => item.id === id && item.sessionId === sessionId)
  if (!prompt || prompt.status !== 'queued' || !origins.includes(prompt.origin)) {
    throw new Error(t('errors.promptNotEditable'))
  }
  return prompt
}

export function movePrompt(
  prompts: PendingPrompt[],
  sessionId: string,
  id: string,
  beforeId: string | null
): PendingPrompt[] {
  const prompt = queuedPrompt(prompts, sessionId, id)
  if (beforeId === id) return prompts
  if (beforeId !== null) queuedPrompt(prompts, sessionId, beforeId)
  const moved = prompts.filter((item) => item.id !== id)
  const index =
    beforeId === null
      ? moved.findLastIndex((item) => item.sessionId === sessionId) + 1
      : moved.findIndex((item) => item.id === beforeId)
  moved.splice(index, 0, prompt)
  return moved
}

// A steered prompt the agent could not take goes ahead of the session's other queued entries.
export function promoteToNext(
  prompts: PendingPrompt[],
  sessionId: string,
  id: string,
  origins: readonly TurnOrigin[] = ['user']
): PendingPrompt[] {
  const prompt = queuedPrompt(prompts, sessionId, id, origins)
  const rest = prompts.filter((item) => item.id !== id)
  const first = rest.findIndex((item) => item.sessionId === sessionId && item.status === 'queued')
  if (first < 0) return prompts
  rest.splice(first, 0, prompt)
  return rest
}

// A turn carries every entry that cannot start one by itself (messages and informs), then the
// oldest entry that can. A slash command goes alone: the agent reads one only at the very start
// of a prompt, so nothing may come before it. If the first turn-starting entry is a message
// (sent now or queued to wake), it takes its own turn ahead of a queued slash command.
export function composeTurn(queued: PendingPrompt[]): {
  entries: PendingPrompt[]
  command: boolean
} {
  const lead = queued.find((entry) => entry.origin !== 'message' && entry.startsTurn)
  const riders = queued.filter((entry) => entry.origin === 'message' || !entry.startsTurn)
  if (lead?.text.trimStart().startsWith('/')) {
    return queued.find((entry) => entry.startsTurn)?.origin === 'message'
      ? { entries: riders, command: false }
      : { entries: [lead], command: true }
  }
  return { entries: lead ? [...riders, lead] : riders, command: false }
}

export interface PromptPiece {
  text: string
  shown: 'operator' | 'context' | 'hidden'
  taskRules?: true
}

export function promptDisplay(pieces: PromptPiece[]): PromptDisplay | undefined {
  if (
    !pieces.some((piece) => piece.shown === 'operator') ||
    !pieces.some((piece) => piece.shown !== 'operator' && !piece.taskRules)
  )
    return undefined
  const display: PromptDisplay = { texts: [], context: [] }
  let offset = 0
  for (const piece of pieces) {
    const range: [number, number] = [offset, offset + piece.text.length]
    if (piece.shown === 'operator') display.texts.push(range)
    if (piece.shown === 'context') display.context.push(range)
    offset += piece.text.length + 2
  }
  return display
}
