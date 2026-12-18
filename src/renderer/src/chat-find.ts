import type { ThreadMessageLike } from '@assistant-ui/react'
import type { FoldItem } from './chat-folds'

export interface FindMatch {
  messageId: string
  foldId?: string
}

export interface ChatFindState {
  sessionId: string
  query: string
  index: number
  target?: string
  // Blocks the search opened, for closing it to fold them again.
  opened: readonly string[]
}

function textOf({ content }: ThreadMessageLike): string {
  if (typeof content === 'string') return content
  return content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
}

function matchingMessages(
  items: readonly FoldItem[],
  matches: (message: ThreadMessageLike) => boolean
): FindMatch[] {
  return items.flatMap((item) => {
    const foldId = item.kind === 'fold' ? item.id : undefined
    const messages = item.kind === 'fold' ? item.messages : [item.message]
    return messages.flatMap((message) =>
      message.id !== undefined && matches(message) ? [{ messageId: message.id, foldId }] : []
    )
  })
}

export function locateMessage(
  items: readonly FoldItem[],
  messageId: string | undefined
): FindMatch | undefined {
  return messageId === undefined
    ? undefined
    : matchingMessages(items, (message) => message.id === messageId)[0]
}

// A palette result remains a match even when FTS token matching differs from substring search.
export function findInChat(
  items: readonly FoldItem[],
  query: string,
  target?: string
): FindMatch[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return []
  return matchingMessages(
    items,
    (message) => message.id === target || textOf(message).toLowerCase().includes(needle)
  )
}

// The match one step on, wrapping around either end.
export const stepMatch = (at: number, count: number, step: 1 | -1): number =>
  (at + step + count) % count

// The folded block a match sits in while that block is closed; opening it lets the chat scroll there.
export const blockToOpen = (
  match: FindMatch | undefined,
  open: readonly string[]
): string | undefined =>
  match?.foldId !== undefined && !open.includes(match.foldId) ? match.foldId : undefined
