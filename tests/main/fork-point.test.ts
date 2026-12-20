import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { forkPoint } from '../../src/main/agents/fork-point'
import { t } from '../../src/renderer/src/strings/t'
import type { ChatItem } from '../../src/shared/types'

const text = (value: string): { type: 'text'; text: string } => ({ type: 'text', text: value })
const sha = (value: string): string => `sha256:${createHash('sha256').update(value).digest('hex')}`

function turn(
  turnId: string,
  replies: [messageId: string | undefined, text: string][]
): ChatItem[] {
  return [
    { kind: 'user', id: `${turnId}-prompt`, turnId, content: [text(`prompt ${turnId}`)] },
    ...replies.map(([messageId, value], index): ChatItem => ({
      kind: 'agent',
      id: `${turnId}-reply-${index}`,
      turnId,
      ...(messageId ? { messageId } : {}),
      content: [text(value)]
    })),
    { kind: 'turn-end', id: `${turnId}-end`, turnId, stopReason: 'end_turn' }
  ]
}

describe('forkPoint', () => {
  it('forks at the turn’s last agent message and keeps the chat up to that turn’s end', () => {
    const items: ChatItem[] = [
      ...turn('t1', [['m1', 'one']]),
      { kind: 'notice', id: 'n1', turnId: null, text: 'Switched account' },
      ...turn('t2', [
        ['m2', 'thinking'],
        ['m3', 'two']
      ]),
      ...turn('t3', [['m4', 'three']])
    ]

    const point = forkPoint(items, 't2', false)

    expect(point.meta).toEqual({
      jetbrains: {
        air: {
          fork: {
            version: 1,
            messageId: 'm3',
            messageFingerprint: sha('two'),
            messageOccurrence: 1
          }
        }
      }
    })
    expect(point.items.map(({ id }) => id)).toEqual([
      't1-prompt',
      't1-reply-0',
      't1-end',
      't2-prompt',
      't2-reply-0',
      't2-reply-1',
      't2-end'
    ])
  })

  it('counts earlier messages with the same text and joins a message split into several items', () => {
    const items: ChatItem[] = [
      ...turn('t1', [['m1', 'done']]),
      ...turn('t2', [
        ['m2', 'do'],
        ['m2', 'ne']
      ])
    ]

    expect(forkPoint(items, 't2', false).meta.jetbrains.air.fork).toMatchObject({
      messageId: 'm2',
      messageFingerprint: sha('done'),
      messageOccurrence: 2
    })
  })

  it('refuses the running last turn and forks a cut-off one at its last item', () => {
    const cutOff = turn('t1', [['m1', 'one']]).slice(0, -1)
    const running = [...cutOff, ...turn('t2', [['m2', 'two']]).slice(0, -1)]

    expect(() => forkPoint(running, 't2', true)).toThrow(t('errors.fork.turnRunning'))
    expect(forkPoint(running, 't1', true).items.map(({ id }) => id)).toEqual([
      't1-prompt',
      't1-reply-0'
    ])
  })

  it('refuses a reply saved without the agent’s message id', () => {
    expect(() => forkPoint(turn('t1', [[undefined, 'one']]), 't1', false)).toThrow(
      t('errors.fork.noMessageId')
    )
  })

  it('refuses a turn the agent did not answer and one that is gone', () => {
    expect(() => forkPoint(turn('t1', []), 't1', false)).toThrow(t('errors.fork.noReply'))
    expect(() => forkPoint(turn('t1', [['m1', 'one']]), 't9', false)).toThrow(
      t('errors.fork.replyGone')
    )
  })
})
