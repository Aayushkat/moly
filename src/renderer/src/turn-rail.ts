import type { ThreadMessageLike } from '@assistant-ui/react'
import { firstText, type FoldMarker, type MessageMetadata } from './chat-thread'

export interface ChatTurn {
  id: string
  text: string
  answer: string
  at?: string
  sender?: string
}

const TICK_HEIGHT = 2
const BAR_HEIGHT = 6
const TICK_PITCH = 6
const BAR_PITCH = BAR_HEIGHT + 4

// A turn starts at what the chat shows as a question: the author's prompt, a message from another
// session, or the prompt another session spawned this one with, which the chat shows as the author's. Moly's folded lines (continue, handoff,
// transfer, compact, handover), added context and the strip's Ask are not questions. Only a
// continue keeps the turn before it waiting for its answer: the agent picks the question back up.
export function chatTurns(messages: readonly ThreadMessageLike[]): ChatTurn[] {
  const turns: ChatTurn[] = []
  let answering: ChatTurn | undefined
  for (const message of messages) {
    if (!message.id) continue
    const meta = (message.metadata?.custom ?? {}) as MessageMetadata
    const sender = meta.senders?.[0]
    if (sender || startsTurn(message, meta)) {
      answering = {
        id: message.id,
        text: firstText(message),
        answer: '',
        at: meta.startedAt,
        sender: sender?.label
      }
      turns.push(answering)
    } else if (message.role === 'user' && meta.origin !== 'continue') {
      answering = undefined
    } else if (answering && message.role === 'assistant' && !meta.process) {
      answering.answer = firstText(message)
      if (answering.answer) answering = undefined
    }
  }
  return turns
}

function startsTurn(message: ThreadMessageLike, meta: MessageMetadata): boolean {
  return (
    message.role === 'user' &&
    (meta.origin === undefined || meta.origin === 'user' || meta.origin === 'spawn') &&
    !meta.context &&
    meta.askedAbout === undefined
  )
}

// What the rail shows, top to bottom: a tick per turn and a bar per folded block. The turns of an
// open block carry its id, so the rail can group them; the block's own marker has no entry,
// unless the block holds no turn to show, when its bar stays, marked open, so the rail can close it.
export type RailEntry =
  | { kind: 'tick'; id: string; turn: ChatTurn; place: number; group?: string }
  | { kind: 'bar'; id: string; fold: FoldMarker; open?: true }

export function railEntries(messages: readonly ThreadMessageLike[]): RailEntry[] {
  const turns = new Map(chatTurns(messages).map((turn) => [turn.id, turn]))
  const entries: RailEntry[] = []
  let group: { fold: FoldMarker; left: number; ticks: number; at: number } | undefined
  let place = 0
  for (const message of messages) {
    const { fold, foldOpen } = (message.metadata?.custom ?? {}) as MessageMetadata
    if (fold) {
      if (foldOpen) group = { fold, left: fold.size, ticks: 0, at: entries.length }
      else entries.push({ kind: 'bar', id: fold.id, fold })
      continue
    }
    const turn = turns.get(message.id ?? '')
    if (turn) {
      entries.push({ kind: 'tick', id: turn.id, turn, place: place++, group: group?.fold.id })
      if (group) group.ticks++
    }
    if (group && --group.left === 0) {
      if (group.ticks === 0)
        entries.splice(group.at, 0, {
          kind: 'bar',
          id: group.fold.id,
          fold: group.fold,
          open: true
        })
      group = undefined
    }
  }
  return entries
}

export interface RailSlot {
  top: number
  height: number
}

// Slots from the rail's top: ticks TICK_PITCH apart, a bar with room around it. Only the ticks
// squeeze, evenly and only once that overflows, so every bar stays whole.
export function railLayout(
  entries: readonly Pick<RailEntry, 'kind'>[],
  height: number
): RailSlot[] {
  if (entries.length === 0) return []
  const heightOf = ({ kind }: Pick<RailEntry, 'kind'>): number =>
    kind === 'bar' ? BAR_HEIGHT : TICK_HEIGHT
  const gaps = entries.slice(0, -1)
  const bars = gaps.filter(({ kind }) => kind === 'bar').length
  const room = height - heightOf(entries[entries.length - 1]) - bars * BAR_PITCH
  const ticks = gaps.length - bars
  const pitch = ticks > 0 ? Math.max(0, Math.min(TICK_PITCH, room / ticks)) : 0
  let top = 0
  return entries.map((entry) => {
    const slot = { top, height: heightOf(entry) }
    top += entry.kind === 'bar' ? BAR_PITCH : pitch
    return slot
  })
}

export interface GroupSpan {
  id: string
  top: number
  height: number
}

// The thin line beside the ticks of each open block, from its first tick to its last.
export function groupSpans(entries: readonly RailEntry[], slots: readonly RailSlot[]): GroupSpan[] {
  const spans = new Map<string, { top: number; bottom: number }>()
  entries.forEach((entry, index) => {
    if (entry.kind !== 'tick' || entry.group === undefined) return
    const { top, height } = slots[index]
    const span = spans.get(entry.group)
    if (span) span.bottom = top + height
    else spans.set(entry.group, { top, bottom: top + height })
  })
  return [...spans].map(([id, { top, bottom }]) => ({ id, top, height: bottom - top }))
}

export function entryAt(slots: readonly RailSlot[], y: number): number | undefined {
  let nearest: number | undefined
  let distance = Infinity
  slots.forEach(({ top, height }, index) => {
    const gap = Math.abs(top + height / 2 - y)
    if (gap < distance) {
      nearest = index
      distance = gap
    }
  })
  return nearest
}

// An entry runs from its message to the next entry's; starts are measured from the view's top.
export function turnsOnScreen(starts: readonly number[], height: number): number[] {
  return starts.flatMap((start, index) =>
    start < height && (starts[index + 1] ?? Infinity) > 0 ? [index] : []
  )
}

// The rail and the transcript sit inside the zoomed chat column: pointer and getBoundingClientRect
// positions are viewport pixels, while scrollTop, clientHeight and the tick tops are the column's
// own.
export function columnPixels(viewportPixels: number, zoom: number): number {
  return viewportPixels / zoom
}
