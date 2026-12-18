import type { ChatEvent, ChatItem, MolyEvent } from '../../shared/types'
import { outputTail } from '../../shared/tool-output'
import { textOf } from '../../shared/content'
import { findDevServerUrl } from '../../shared/dev-url'

export type ChatDelta = Extract<MolyEvent, { type: 'chat-append' | 'chat-tool-output' }>
interface Preview {
  tail: string
  line: string
}
const PREVIEW_LENGTH = 1000
const EMPTY: Preview = { tail: '', line: '' }
const previews = new WeakMap<ChatItem, Preview>()

function devUrlAfter(previous: Preview, text: string): string | null {
  return previous.tail.length < PREVIEW_LENGTH ? findDevServerUrl(previous.tail + text) : null
}

function appendPreview(previous: Preview, text: string): Preview {
  const lines = (previous.tail + text).split('\n')
  return {
    tail: (lines.at(-1) ?? '').slice(0, PREVIEW_LENGTH),
    line: (lines.map((line) => line.trim()).findLast(Boolean) ?? previous.line).slice(
      0,
      PREVIEW_LENGTH
    )
  }
}

function previewOf(item: Extract<ChatItem, { kind: 'agent' | 'user' | 'thought' }>): Preview {
  let preview = previews.get(item)
  if (!preview) {
    preview = appendPreview(EMPTY, textOf(item.content))
    previews.set(item, preview)
  }
  return preview
}

export function lastLineOf(item: ChatItem): string {
  return item.kind === 'agent' ? previewOf(item).line : ''
}

export interface ChatPreview extends Preview {
  itemId: string | null
}

export function historyLastLine(items: ChatItem[]): string {
  return items.map(lastLineOf).findLast(Boolean) ?? ''
}

export function historyPreview(items: ChatItem[]): ChatPreview {
  const item = items.findLast((item) => item.kind === 'agent')
  return {
    tail: item?.kind === 'agent' ? previewOf(item).tail : '',
    line: historyLastLine(items),
    itemId: item?.id ?? null
  }
}

export function updatePreview(previous: ChatPreview, event: ChatEvent): ChatPreview {
  if (event.type === 'chat-replace') return historyPreview(event.items)
  if (event.type === 'chat' && event.item.kind === 'agent') {
    const preview = historyPreview([event.item])
    return { ...preview, line: preview.line || previous.line }
  }
  if (event.type === 'chat-append' && event.itemId === previous.itemId)
    return { ...appendPreview(previous, event.text), itemId: previous.itemId }
  return previous
}

export function applyDeltas(
  previous: {
    chats: Record<string, ChatItem[]>
    lastLine: Record<string, string>
    chatPreviews: Record<string, ChatPreview>
    devServerUrls: Record<string, string>
  },
  deltas: ChatDelta[]
): {
  chats: Record<string, ChatItem[]>
  lastLine: Record<string, string>
  chatPreviews: Record<string, ChatPreview>
  devServerUrls: Record<string, string>
} {
  const chats = { ...previous.chats }
  let lastLine = previous.lastLine
  let chatPreviews = previous.chatPreviews
  let devServerUrls = previous.devServerUrls
  const copied = new Set<string>()
  for (const delta of deltas) {
    const items = chats[delta.sessionId]
    const index = items?.findLastIndex(({ id }) => id === delta.itemId) ?? -1
    if (!items || index < 0) {
      const preview = chatPreviews[delta.sessionId]
      if (preview && delta.type === 'chat-append' && delta.itemId === preview.itemId) {
        const url = devUrlAfter(preview, delta.text)
        if (url && url !== devServerUrls[delta.sessionId]) {
          if (devServerUrls === previous.devServerUrls) devServerUrls = { ...devServerUrls }
          devServerUrls[delta.sessionId] = url
        }
        const next = updatePreview(preview, delta)
        if (next.tail !== preview.tail || next.line !== preview.line) {
          if (chatPreviews === previous.chatPreviews) chatPreviews = { ...chatPreviews }
          chatPreviews[delta.sessionId] = next
        }
        if (next.line && next.line !== lastLine[delta.sessionId]) {
          if (lastLine === previous.lastLine) lastLine = { ...lastLine }
          lastLine[delta.sessionId] = next.line
        }
      }
      continue
    }
    const item = items[index]
    const text = delta.text
    let next: ChatItem
    if (delta.type === 'chat-tool-output') {
      if (item.kind !== 'tool') continue
      next = { ...item, output: outputTail((item.output ?? '') + text) }
    } else {
      if (item.kind === 'tool' || !('content' in item)) continue
      const tail = item.content.at(-1)
      if (tail?.type !== 'text') continue
      next = { ...item, content: item.content.with(-1, { ...tail, text: tail.text + text }) }
      if (item.kind === 'agent') {
        const preview = previewOf(item)
        const url = devUrlAfter(preview, text)
        if (url && url !== devServerUrls[delta.sessionId]) {
          if (devServerUrls === previous.devServerUrls) devServerUrls = { ...devServerUrls }
          devServerUrls[delta.sessionId] = url
        }
        previews.set(next, appendPreview(preview, text))
      }
    }
    if (!copied.has(delta.sessionId)) {
      chats[delta.sessionId] = [...items]
      copied.add(delta.sessionId)
    }
    chats[delta.sessionId][index] = next
    const line = lastLineOf(next)
    if (line && line !== lastLine[delta.sessionId]) {
      if (lastLine === previous.lastLine) lastLine = { ...lastLine }
      lastLine[delta.sessionId] = line
    }
  }
  return { chats, lastLine, chatPreviews, devServerUrls }
}
