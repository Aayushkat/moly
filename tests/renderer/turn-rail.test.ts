import type { ThreadMessageLike } from '@assistant-ui/react'
import { describe, expect, it } from 'vitest'
import type { ChatItem } from '../../src/shared/types'
import { threadConverter, type FoldMarker } from '../../src/renderer/src/chat-thread'
import {
  chatTurns,
  columnPixels,
  entryAt,
  groupSpans,
  railEntries,
  railLayout,
  RAIL_LABEL_ROOM,
  turnsOnScreen,
  type RailEntry
} from '../../src/renderer/src/turn-rail'
import { en } from '../../src/renderer/src/strings/en'
import { t } from '../../src/renderer/src/strings/t'

function text(value: string): { type: 'text'; text: string } {
  return { type: 'text', text: value }
}

function prompt(
  turnId: string,
  value: string,
  extra: Partial<Extract<ChatItem, { kind: 'user' }>> = {}
): ChatItem {
  return {
    kind: 'user',
    id: `${turnId}-u`,
    turnId,
    content: [text(value)],
    createdAt: `2026-11-17T08:${turnId.slice(1).padStart(2, '0')}:00Z`,
    ...extra
  }
}

function answer(turnId: string, value: string): ChatItem[] {
  return [
    { kind: 'thought', id: `${turnId}-th`, turnId, content: [text('Thinking')] },
    { kind: 'agent', id: `${turnId}-a`, turnId, content: [text(value)] },
    { kind: 'turn-end', id: `${turnId}-e`, turnId, stopReason: 'end_turn' }
  ]
}

function envelope(label: string, body: string): string {
  return en.comms.envelope
    .replace('{label}', label)
    .replace('{id}', 'abc')
    .replace('{taskTitle}', 'Moly Lab')
    .replace('{text}', body)
}

function turnsOf(items: ChatItem[]): ReturnType<typeof chatTurns> {
  return chatTurns(threadConverter()(items))
}

describe('chatTurns', () => {
  it('lists the author’s prompts with the opening of their answers and when they were sent', () => {
    expect(
      turnsOf([
        prompt('t1', 'Where is the work now?'),
        ...answer('t1', 'All tickets are filed.'),
        prompt('t2', 'File it'),
        ...answer('t2', 'Filed ENG-71.')
      ])
    ).toEqual([
      {
        id: 't1:user',
        text: 'Where is the work now?',
        answer: 'All tickets are filed.',
        at: '2026-11-17T08:01:00Z',
        sender: undefined
      },
      {
        id: 't2:user',
        text: 'File it',
        answer: 'Filed ENG-71.',
        at: '2026-11-17T08:02:00Z',
        sender: undefined
      }
    ])
  })

  it('counts a message from another session and names its sender', () => {
    const [turn] = turnsOf([
      prompt('t1', envelope('Orchestrator', 'Candidate bug'), { origin: 'message' }),
      ...answer('t1', 'Checked the code.')
    ])
    expect(turn).toMatchObject({
      id: 't1:user',
      text: 'Candidate bug',
      answer: 'Checked the code.',
      sender: 'Orchestrator'
    })
  })

  it('counts the prompt Moly opened the session with and prompts replayed without an origin', () => {
    expect(
      turnsOf([
        prompt('t1', 'Build the rail', { origin: 'spawn' }),
        ...answer('t1', 'Building.'),
        prompt('t2', 'And the card', { createdAt: undefined }),
        ...answer('t2', 'Added.')
      ]).map(({ text, at }) => ({ text, at }))
    ).toEqual([
      { text: 'Build the rail', at: '2026-11-17T08:01:00Z' },
      { text: 'And the card', at: undefined }
    ])
  })

  it.each<[string, Partial<Extract<ChatItem, { kind: 'user' }>>]>([
    ['a continue request', { origin: 'continue', reason: 'restart' }],
    ['a handoff request', { origin: 'handoff' }],
    ['a transfer request', { origin: 'transfer' }],
    ['a handover prompt', { origin: 'handover' }],
    ['a compact line', { origin: 'compact' }],
    ['a continuation', { origin: 'continue', process: 'continuation' }],
    ['added context', { context: true }]
  ])('skips %s; only a continue hands its answer to the turn before', (_, extra) => {
    const turns = turnsOf([
      prompt('t1', 'Question'),
      { kind: 'turn-end', id: 't1-e', turnId: 't1', stopReason: 'cancelled' },
      prompt('t2', 'From Moly', extra),
      ...answer('t2', 'Answer to Moly')
    ])
    expect(turns.map(({ text, answer }) => ({ text, answer }))).toEqual(
      extra.origin === 'continue'
        ? [{ text: 'Question', answer: 'Answer to Moly' }]
        : [{ text: 'Question', answer: '' }]
    )
  })

  it('skips the strip’s Ask about a background task', () => {
    const ask = t('prompts.askBackground', { name: 'npm test' })
    expect(turnsOf([prompt('t1', ask), ...answer('t1', 'It is the test run.')])).toEqual([])
  })

  it('takes the answer from after a folded line when the turn had none before it', () => {
    const [turn] = turnsOf([
      prompt('t1', 'Question'),
      { kind: 'turn-end', id: 't1-e', turnId: 't1', stopReason: 'cancelled' },
      prompt('t2', 'Moly Lab restarted.', { origin: 'continue' }),
      ...answer('t2', 'Continuing the answer.')
    ])
    expect(turn.answer).toBe('Continuing the answer.')
  })

  it('leaves the answer empty while the agent has written no text', () => {
    expect(turnsOf([prompt('t1', 'Question')])[0].answer).toBe('')
  })
})

const ticks = (count: number): { kind: 'tick' }[] =>
  Array.from({ length: count }, () => ({ kind: 'tick' }))
const bar = { kind: 'bar' } as const
const tops = (slots: { top: number }[]): number[] => slots.map(({ top }) => top)

describe('railLayout', () => {
  it('places ticks 6 px apart from the top while they fit', () => {
    expect(tops(railLayout(ticks(4), 400))).toEqual([0, 6, 12, 18])
  })

  it('squeezes ticks evenly into the height once 6 px apart overflows', () => {
    const layout = railLayout(ticks(101), 302)
    expect(layout[1].top).toBe(3)
    expect(layout.at(-1)?.top).toBe(300)
  })

  it('places nothing for no entries and one tick at the top for one', () => {
    expect(railLayout([], 300)).toEqual([])
    expect(tops(railLayout(ticks(1), 300))).toEqual([0])
  })

  it('gives a bar its own height and room, with ticks 6 px apart around it', () => {
    const layout = railLayout([{ kind: 'tick' }, bar, { kind: 'tick' }, { kind: 'tick' }], 400)
    expect(layout).toEqual([
      { top: 0, height: 2 },
      { top: 6, height: 6 },
      { top: 16, height: 2 },
      { top: 22, height: 2 }
    ])
  })

  it('keeps every bar whole when ticks squeeze', () => {
    const entries = [bar, ...ticks(100), bar, ...ticks(100), bar]
    const layout = railLayout(entries, 400)
    const bars = layout.filter((_, index) => entries[index].kind === 'bar')
    expect(bars.map(({ top }) => top)).toEqual([0, expect.any(Number), expect.any(Number)])
    layout.forEach((slot, index) => {
      const next = layout[index + 1]
      if (entries[index].kind === 'bar' && next) expect(next.top - slot.top).toBe(10)
    })
    expect(layout.at(-1)?.top).toBeCloseTo(400 - 6)
  })

  it('gives a month 12 px and room, and leaves room above a labelled entry for its label', () => {
    const layout = railLayout(
      [{ kind: 'month' }, { kind: 'bar', label: 'Dec' }, { kind: 'tick' }, { kind: 'tick' }],
      400
    )
    expect(layout).toEqual([
      { top: 0, height: 12 },
      { top: 16 + RAIL_LABEL_ROOM, height: 6 },
      { top: 26 + RAIL_LABEL_ROOM, height: 2 },
      { top: 32 + RAIL_LABEL_ROOM, height: 2 }
    ])
  })
})

describe('entryAt', () => {
  it('returns the tick nearest the pointer, clamped to the ends', () => {
    const slots = railLayout(ticks(4), 400)
    expect(entryAt(slots, 7)).toBe(1)
    expect(entryAt(slots, 11)).toBe(2)
    expect(entryAt(slots, -20)).toBe(0)
    expect(entryAt(slots, 300)).toBe(3)
  })

  it('picks a bar or a tick beside it by the nearer centre', () => {
    const slots = railLayout([{ kind: 'tick' }, bar, { kind: 'tick' }], 400)
    expect(entryAt(slots, 1)).toBe(0)
    expect(entryAt(slots, 9)).toBe(1)
    expect(entryAt(slots, 12)).toBe(1)
    expect(entryAt(slots, 16)).toBe(2)
  })

  it('returns nothing on an empty rail', () => {
    expect(entryAt([], 10)).toBeUndefined()
  })
})

const fold = (id: string): FoldMarker => ({
  id,
  label: id,
  size: 0,
  first: 'a',
  last: 'b',
  events: 0,
  messages: 0,
  merged: 0,
  stuck: 0
})

describe('railEntries', () => {
  const user = (id: string): ThreadMessageLike => ({
    id,
    role: 'user',
    content: [{ type: 'text', text: id }]
  })
  const assistant = (id: string): ThreadMessageLike => ({
    id,
    role: 'assistant',
    content: [{ type: 'text', text: id }]
  })
  const marker = (id: string, size: number, foldOpen: boolean): ThreadMessageLike => ({
    id,
    role: 'system',
    content: [{ type: 'text', text: '' }],
    metadata: {
      custom: {
        fold: { ...fold(id), size },
        foldOpen
      }
    }
  })

  it('shows a folded block as one bar among the ticks of the messages around it', () => {
    const entries = railEntries([marker('fold:a', 2, false), user('u1'), user('u2')])
    expect(entries.map(({ kind, id }) => [kind, id])).toEqual([
      ['bar', 'fold:a'],
      ['tick', 'u1'],
      ['tick', 'u2']
    ])
  })

  it('keeps the bar of an open block that has no turn to show', () => {
    const entries = railEntries([
      user('u0'),
      marker('fold:a', 1, true),
      assistant('e1'),
      user('u1')
    ])
    expect(entries.map(({ kind, id }) => [kind, id])).toEqual([
      ['tick', 'u0'],
      ['bar', 'fold:a'],
      ['tick', 'u1']
    ])
    expect(entries[1]).toMatchObject({ open: true })
  })

  it('groups the ticks of an open block, without a bar for it, and numbers ticks only', () => {
    const entries = railEntries([
      marker('fold:a', 2, false),
      marker('fold:b', 2, true),
      user('u1'),
      user('u2'),
      user('u3')
    ])
    expect(
      entries.map((entry) => [entry.id, entry.kind === 'tick' ? entry.group?.id : 'bar'])
    ).toEqual([
      ['fold:a', 'bar'],
      ['u1', 'fold:b'],
      ['u2', 'fold:b'],
      ['u3', undefined]
    ])
    expect(entries.flatMap((entry) => (entry.kind === 'tick' ? [entry.place] : []))).toEqual([
      0, 1, 2
    ])
  })
})

describe('turnsOnScreen', () => {
  it('counts a turn on screen from its message until the next turn starts', () => {
    expect(turnsOnScreen([-900, -300, 100, 400, 700], 400)).toEqual([1, 2])
  })

  it('leaves out turns whose message is not rendered', () => {
    expect(turnsOnScreen([0, Infinity], 400)).toEqual([0])
  })
})

describe('columnPixels', () => {
  it('turns viewport pixels into the zoomed column’s own pixels', () => {
    expect(columnPixels(260, 1.3)).toBeCloseTo(200)
    expect(columnPixels(160, 0.8)).toBeCloseTo(200)
    expect(columnPixels(200, 1)).toBe(200)
  })
})

describe('groupSpans', () => {
  it('spans each open block from its first tick to its last', () => {
    const tick = (id: string, group?: string): RailEntry => ({
      kind: 'tick',
      id,
      place: 0,
      group: group === undefined ? undefined : fold(group),
      turn: { id, text: id, answer: '' }
    })
    const entries = [tick('a'), tick('b', 'g'), tick('c', 'g'), tick('d')]
    expect(groupSpans(entries, railLayout(entries, 400))).toEqual([{ id: 'g', top: 6, height: 8 }])
  })
})
