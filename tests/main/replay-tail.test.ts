import { expect, it } from 'vitest'
import { mergeReplay } from '../../src/main/agents/replay-tail'
import type { ChatItem } from '../../src/shared/types'

const text = (value: string): { type: 'text'; text: string }[] => [{ type: 'text', text: value }]

it.each([undefined, null, { arguments: { count: 2 } }])(
  'keeps saved tool input when replay supplies only part of it: %j',
  (input) => {
    const tool: Extract<ChatItem, { kind: 'tool' }> = {
      kind: 'tool',
      id: 'call',
      turnId: 'saved-turn-0',
      title: 'Read',
      toolName: null,
      status: 'in_progress',
      startedAt: '2026-12-10T00:00:00Z',
      content: [],
      input: { server: 'molylab', tool: 'read_session', arguments: { session: 'worker', count: 1 } }
    }
    const saved = [...turn(0, '', false), tool]
    const replayed = [
      ...turn(0, '', false, 'replay'),
      { ...tool, turnId: 'replay-turn-0', status: 'completed' as const, input }
    ]
    const merged = mergeReplay(saved, replayed)
    expect(merged.find((item) => item.kind === 'tool')).toMatchObject({
      status: 'completed',
      input: {
        server: 'molylab',
        tool: 'read_session',
        arguments: { session: 'worker', count: input ? 2 : 1 }
      }
    })
    expect(mergeReplay(merged, replayed)).toEqual(merged)
  }
)

it('treats the agent message id as identity, so a saved reply matches its replayed copy', () => {
  const withId = (items: ChatItem[], messageId: string): ChatItem[] =>
    items.map((item) => (item.kind === 'agent' ? { ...item, messageId } : item))
  const saved = withId(turn(0, 'done', false), 'live-id')
  const replayed = withId(turn(0, 'done', true, 'replay'), 'log-id')
  expect(mergeReplay(saved, replayed)).toEqual(saved)
})

function turn(n: number, reply: string, finished: boolean, run = 'saved'): ChatItem[] {
  const turnId = `${run}-turn-${n}`
  return [
    { kind: 'user', id: `${run}-u${n}-${reply.length}`, turnId, content: text(`prompt ${n}`) },
    ...(reply
      ? [
          {
            kind: 'agent' as const,
            id: `${run}-a${n}-${reply.length}`,
            turnId,
            content: text(reply)
          }
        ]
      : []),
    ...(finished
      ? [
          {
            kind: 'turn-end' as const,
            id: `${run}-e${n}-${reply.length}`,
            turnId,
            stopReason: 'end_turn'
          }
        ]
      : [])
  ]
}

// A replay rebuilds the chat with fresh ids every time.
const replay = (turns: number, run: string): ChatItem[] =>
  Array.from({ length: turns }, (_, i) => turn(i, 'complete reply', true, run)).flat()

const savedShapes = (turns: number): ChatItem[][] =>
  Array.from({ length: turns }, (_, last) => {
    const finished = Array.from({ length: last }, (_, i) => turn(i, 'complete reply', true)).flat()
    return [
      finished.slice(),
      [...finished, ...turn(last, '', false)],
      [...finished, ...turn(last, 'part', false)],
      [...finished, ...turn(last, 'complete reply', true)]
    ]
  }).flat()

it.each(savedShapes(4).map((saved, index) => [index, saved] as const))(
  'merging the same replay twice equals merging it once (saved shape %i)',
  (_, saved) => {
    const once = mergeReplay(saved, replay(4, 'first'))
    const twice = mergeReplay(once, replay(4, 'second'))
    expect(twice).toEqual(once)
  }
)

it('retains recorded reply times when replay extends an unfinished saved reply', () => {
  const saved = turn(0, 'part', false)
  const reply = saved.find((item) => item.kind === 'agent')
  if (!reply || reply.kind !== 'agent') throw new Error('Missing reply')
  reply.createdAt = '2026-11-15T10:32:00.000Z'
  const merged = mergeReplay(saved, turn(0, 'partial and more', true, 'replay'))
  expect(merged.find((item) => item.kind === 'agent')).toMatchObject({
    content: text('partial and more'),
    createdAt: reply.createdAt
  })
  expect(mergeReplay(merged, turn(0, 'partial and more', true, 'again'))).toEqual(merged)
})

it('retains completed reply timing when the agent replays history without timestamps', () => {
  const saved = turn(0, 'complete reply', true).map((item) =>
    item.kind === 'agent'
      ? { ...item, createdAt: '2026-11-15T10:32:00.000Z', durationMs: 72_000 }
      : item
  )
  expect(mergeReplay(saved, replay(1, 'replayed'))).toEqual(saved)
})
