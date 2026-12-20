import { createHash } from 'node:crypto'
import { textOf } from '../../shared/content'
import { LocalizedError } from '../../shared/localized-error'
import type { ChatItem } from '../../shared/types'

// Both adapters read this unstable extension of session/fork. They find messageId in the source's
// stored history; the fingerprint and its 1-based occurrence among the agent messages before it
// are the fallback when the id is not found there.
export interface ForkMeta {
  jetbrains: {
    air: {
      fork: {
        version: 1
        messageId: string
        messageFingerprint: string
        messageOccurrence: number
      }
    }
  }
}

export interface ForkPoint {
  meta: ForkMeta
  // The chat as it stood at the end of the turn, without the source's notices.
  items: ChatItem[]
}

type AgentItem = Extract<ChatItem, { kind: 'agent' }>

// A message the agent split around tool calls is several items with one id, and one message to it.
// Only the chat's last turn can be the one running; any other turn with no end was cut off, by a
// quit or a crash, and ends at its last item.
export function forkPoint(items: readonly ChatItem[], turnId: string, working: boolean): ForkPoint {
  const ended = items.findIndex((item) => item.kind === 'turn-end' && item.turnId === turnId)
  const end = ended >= 0 ? ended : items.findLastIndex((item) => item.turnId === turnId)
  if (end < 0) throw new LocalizedError('errors.fork.replyGone')
  const lastTurn = items.findLast((item) => item.turnId !== null)?.turnId
  if (ended < 0 && working && lastTurn === turnId)
    throw new LocalizedError('errors.fork.turnRunning')
  const prefix = items.slice(0, end + 1)
  const reply = prefix.findLast(
    (item): item is AgentItem => item.kind === 'agent' && item.turnId === turnId
  )
  if (!reply) throw new LocalizedError('errors.fork.noReply')
  const { messageId } = reply
  if (!messageId) throw new LocalizedError('errors.fork.noMessageId')
  const texts = new Map<string, string>()
  for (const item of prefix)
    if (item.kind === 'agent' && item.messageId)
      texts.set(item.messageId, (texts.get(item.messageId) ?? '') + textOf(item.content))
  const target = texts.get(messageId) ?? ''
  let messageOccurrence = 0
  for (const [id, text] of texts) {
    if (text === target) messageOccurrence++
    if (id === messageId) break
  }
  return {
    meta: {
      jetbrains: {
        air: {
          fork: {
            version: 1,
            messageId,
            messageFingerprint: fingerprint(target),
            messageOccurrence
          }
        }
      }
    },
    items: prefix.filter((item) => item.kind !== 'notice')
  }
}

function fingerprint(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`
}
