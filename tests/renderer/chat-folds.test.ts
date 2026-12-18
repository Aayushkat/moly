import type { ThreadMessageLike } from '@assistant-ui/react'
import { describe, expect, it } from 'vitest'
import {
  foldChat,
  foldLabel,
  foldSummary,
  orchestratorFolds,
  sessionFolds,
  visibleMessages,
  type FoldBlock,
  type FoldItem
} from '../../src/renderer/src/chat-folds'
import type { MessageMetadata } from '../../src/renderer/src/chat-thread'

// Local times, so the day boundaries hold in any time zone.
const at = (day: number, hour: number): string => new Date(2026, 10, day, hour).toISOString()
const NOW = new Date(2026, 10, 19, 15)

const message = (id: string, custom: MessageMetadata = {}): ThreadMessageLike => ({
  id,
  role: 'assistant',
  content: [{ type: 'text', text: id }],
  metadata: { custom: { ...custom } }
})
const line = (id: string, lineAt: string, custom: MessageMetadata = {}): ThreadMessageLike =>
  message(id, { lineAt, ...custom })
const compact = (
  id: string,
  status: 'writing' | 'failed' | 'stopped' | 'written'
): ThreadMessageLike => message(id, { process: 'handover', compactOutcome: { status } })

const shape = (items: FoldItem[]): (string | string[])[] =>
  items.map((item) =>
    item.kind === 'fold' ? item.messages.map(({ id }) => id ?? '') : (item.message.id ?? '')
  )
const folds = (items: FoldItem[]): FoldBlock[] =>
  items.filter((item): item is FoldBlock => item.kind === 'fold')

describe('sessionFolds', () => {
  it('folds everything before the last finished Smart compact into one block', () => {
    const items = sessionFolds([
      message('a', { startedAt: at(16, 9) }),
      compact('first', 'written'),
      message('b', { startedAt: at(17, 10) }),
      compact('second', 'written'),
      message('c', { startedAt: at(18, 11) })
    ])
    expect(shape(items)).toEqual([['a', 'first', 'b'], 'second', 'c'])
    expect(folds(items)[0]).toMatchObject({ digest: { from: at(16, 9), to: at(17, 10) } })
    expect(foldLabel(folds(items)[0], NOW)).toBe('Earlier · 3 messages · Nov 16 – Nov 17')
  })

  it('leaves the chat open when no Smart compact has finished', () => {
    const items = sessionFolds([
      message('a'),
      compact('running', 'writing'),
      message('b'),
      compact('broken', 'failed'),
      compact('stopped', 'stopped')
    ])
    expect(shape(items)).toEqual(['a', 'running', 'b', 'broken', 'stopped'])
  })
})

describe('orchestratorFolds', () => {
  it('folds each past day into its own block and keeps today open', () => {
    const items = orchestratorFolds(
      [
        line('e16', at(16, 10)),
        message('m16', { startedAt: at(16, 11) }),
        message('replay'),
        line('e18', at(18, 23)),
        line('e19', at(19, 0)),
        message('m19', { startedAt: at(19, 9) })
      ],
      NOW
    )
    expect(shape(items)).toEqual([['e16', 'm16'], ['replay', 'e18'], 'e19', 'm19'])
    expect(folds(items)[0]).toMatchObject({
      day: '2026-11-16',
      digest: { from: at(16, 10), to: at(16, 11) }
    })
    expect(folds(items).map((fold) => foldLabel(fold, NOW))).toEqual([
      'Nov 16 · 1 event · 1 message',
      'Yesterday · 1 event · 1 message'
    ])
  })

  it('shows a day that lives only in the archive as a block with its summary, in its place', () => {
    const archived = [
      { day: '2026-11-10', events: 400, messages: 9, merged: 5, stuck: 1 },
      { day: '2026-11-16', events: 30, messages: 2, merged: 1, stuck: 0 }
    ]
    const items = orchestratorFolds(
      [line('e16', at(16, 10)), message('m19', { startedAt: at(19, 9) })],
      NOW,
      archived
    )
    expect(shape(items)).toEqual([[], ['e16'], 'm19'])
    expect(folds(items).map((fold) => foldLabel(fold, NOW))).toEqual([
      'Nov 10 · 400 events · 9 messages',
      'Nov 16 · 31 events · 2 messages'
    ])
  })

  it('keeps an undoable merge row open for 48 hours, then folds it into its day', () => {
    const undoMerge = { projectId: 'p', taskId: 't' }
    const items = orchestratorFolds(
      [
        line('old merge', at(17, 14), { undoMerge }),
        line('merge at 48 hours', at(17, 15), { undoMerge }),
        line('e18', at(18, 9)),
        line('recent merge', at(18, 10), { undoMerge }),
        line('e18 later', at(18, 11))
      ],
      NOW
    )
    expect(shape(items)).toEqual([
      ['old merge', 'merge at 48 hours'],
      ['e18', 'e18 later'],
      'recent merge'
    ])
  })

  it('names a day of another year with its year', () => {
    const [fold] = folds(
      orchestratorFolds([line('e', new Date(2025, 11, 31, 12).toISOString())], NOW)
    )
    expect(foldLabel(fold, NOW)).toBe('Dec 31, 2025 · 1 event')
  })
})

describe('fold summary', () => {
  it('shows plain text in the first and last digest texts, preserving link syntax', () => {
    const [fold] = folds(
      orchestratorFolds(
        [
          message('# **First** *line* with `code`', { startedAt: at(16, 9) }),
          message('- **Last** _plain words_ [link](https://example.com)', {
            startedAt: at(16, 10)
          })
        ],
        NOW
      )
    )
    expect(fold.digest).toMatchObject({
      first: 'First line with code',
      last: 'Last plain words [link](https://example.com)'
    })
  })

  it.each(['✅', '⏳', '⏸', '⚠️'])('drops a trailing %s status line', (icon) => {
    const [fold] = folds(
      orchestratorFolds(
        [
          message(`**Result.**\r\n\r\n${icon} **Status.** More details.\r\n \r\n`, {
            startedAt: at(16, 9)
          })
        ],
        NOW
      )
    )
    expect(fold.digest).toMatchObject({ first: 'Result.', last: 'Result.' })
  })

  it('skips status-only and markdown-only texts when choosing the first and last', () => {
    const [fold] = folds(
      orchestratorFolds(
        [
          message('⏳ **Still working.**', { startedAt: at(16, 9) }),
          message('**Result.**', { startedAt: at(16, 10) }),
          message('```ts\nconst hidden = true\n```', { startedAt: at(16, 11) }),
          message('✅ **Done.**', { startedAt: at(16, 12) })
        ],
        NOW
      )
    )
    expect(fold.digest).toMatchObject({ first: 'Result.', last: 'Result.' })
  })

  it('keeps a middle status line and a trailing icon without a bold label', () => {
    const [fold] = folds(
      orchestratorFolds(
        [message('⏳ **Still working.**\nMore work.\n✅ Done.', { startedAt: at(16, 9) })],
        NOW
      )
    )
    expect(fold.digest).toMatchObject({
      first: '⏳ Still working.\nMore work.\n✅ Done.',
      last: '⏳ Still working.\nMore work.\n✅ Done.'
    })
  })

  it('counts the lines that tell of a merge or a stuck task and keeps the first and last text', () => {
    const [fold] = folds(
      orchestratorFolds(
        [
          line('a', at(16, 9), { lineOutcome: 'merged' }),
          line('b', at(16, 10), { lineOutcome: 'merged' }),
          line('c', at(16, 11), { lineOutcome: 'stuck' }),
          message('d', { startedAt: at(16, 12) }),
          message('e', { startedAt: at(19, 9) })
        ],
        NOW
      )
    )
    expect(fold.digest).toMatchObject({ merged: 2, stuck: 1, first: 'a', last: 'd' })
    expect(foldSummary(fold.digest)).toBe('2 tasks merged, 1 got stuck in checks')
    expect(foldSummary({ merged: 0, stuck: 0 })).toBe('')
  })

  it('tells the rail how many messages follow an open block’s marker', () => {
    const items = sessionFolds([message('a'), message('b'), compact('c', 'written'), message('d')])
    const [marker] = visibleMessages(items, new Set(['fold:earlier']), NOW)
    expect(marker.metadata?.custom?.fold).toMatchObject({ id: 'fold:earlier', size: 2 })
  })
})

describe('visibleMessages', () => {
  const items = sessionFolds([message('a'), message('b'), compact('c', 'written'), message('d')])
  const ids = (open: string[]): (string | undefined)[] =>
    visibleMessages(items, new Set(open), NOW).map(({ id }) => id)

  it('stands a folded block in as one marker', () => {
    expect(ids([])).toEqual(['fold:earlier', 'c', 'd'])
  })

  it('puts an open block’s messages after its marker', () => {
    expect(ids(['fold:earlier'])).toEqual(['fold:earlier', 'a', 'b', 'c', 'd'])
    const [marker] = visibleMessages(items, new Set(['fold:earlier']), NOW)
    expect(marker.metadata?.custom).toMatchObject({ foldOpen: true })
  })
})

describe('foldChat', () => {
  const orchestrator = { kind: 'orchestrator', now: NOW } as const
  it('never folds the live message, even from a past day or with a line after it', () => {
    const old = [
      message('a', { startedAt: at(16, 9) }),
      message('live', { startedAt: at(17, 9) }),
      line('late', at(17, 10))
    ]
    expect(shape(foldChat(old, { ...orchestrator, running: true }))).toEqual([
      ['a'],
      'live',
      'late'
    ])
    expect(shape(foldChat(old, { ...orchestrator, running: false }))).toEqual([
      ['a'],
      ['live', 'late']
    ])
  })

  it('keeps a block id unique when a late line falls on a day already folded', () => {
    const chat = [
      message('a', { startedAt: at(17, 9) }),
      message('live', { startedAt: at(17, 23) }),
      line('late', at(17, 23))
    ]
    const items = foldChat(chat, { ...orchestrator, running: true })
    expect(shape(items)).toEqual([['a'], 'live', 'late'])
    expect(folds(items)).toHaveLength(1)
  })
})
