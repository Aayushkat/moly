import type { ContentBlock } from '@agentclientprotocol/sdk'
import type { ChatItem } from './types'

export function textOf(blocks: ContentBlock[]): string {
  return blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')
}

// The agent's replies, each as one piece: messages with no tool call or thought between them are
// read as one, though each is its own item.
export function replyTexts(items: readonly ChatItem[], turnId?: string): string[] {
  const replies: { turnId: string; text: string }[] = []
  let previous: ChatItem | undefined
  for (const item of items) {
    if (item.kind === 'agent') {
      const text = textOf(item.content)
      const open = previous?.kind === 'agent' && previous.turnId === item.turnId
      if (open) replies[replies.length - 1].text += text
      else replies.push({ turnId: item.turnId, text })
    }
    previous = item
  }
  return replies
    .filter((reply) => turnId === undefined || reply.turnId === turnId)
    .map(({ text }) => text)
}

export function lastReplyText(items: readonly ChatItem[], turnId?: string): string {
  return replyTexts(items, turnId).at(-1) ?? ''
}
