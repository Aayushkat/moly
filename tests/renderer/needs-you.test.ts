import { expect, it } from 'vitest'
import {
  arrivals,
  cardOpen,
  questionRef,
  hideResult,
  orderNeedsYou,
  resultKey,
  resultsInOrder,
  rowKey,
  visibleNeedsYou,
  type NeedsYou
} from '../../src/renderer/src/needs-you'
import type { PullRow } from '../../src/renderer/src/pull-requests'
import { pullOf } from '../fixtures/pull-request'

const space = { id: 'work', name: 'Work', color: 0, icon: 'briefcase' as const }

function row(sessionId: string, kind: NeedsYou['kind'], since: string): NeedsYou {
  return {
    kind,
    space,
    sessionId,
    requestId: kind === 'permission' ? `${sessionId}-request` : null,
    questionRef: kind === 'question' ? 'wait' : null,
    title: sessionId,
    since
  }
}

it('orders permissions, questions, errors, then finished work, oldest first in each', () => {
  const rows = [
    row('done-late', 'finished', '2026-11-16T10:05:00Z'),
    row('stopped', 'stopped', '2026-11-16T10:04:00Z'),
    row('asks-late', 'question', '2026-11-16T10:03:00Z'),
    row('done-early', 'finished', '2026-11-16T09:00:00Z'),
    row('allow-late', 'permission', '2026-11-16T10:02:00Z'),
    row('asks-early', 'question', '2026-11-16T10:01:00Z'),
    row('allow-early', 'permission', '2026-11-16T10:00:00Z')
  ]
  expect(orderNeedsYou(rows).map(({ sessionId }) => sessionId)).toEqual([
    'allow-early',
    'allow-late',
    'asks-early',
    'asks-late',
    'stopped',
    'done-early',
    'done-late'
  ])
})

it('a card stays open while its request is open, its session still asks, or until its session changes status', () => {
  const asked = '2026-11-16T10:00:00Z'
  const permission = rowKey(row('s1', 'permission', 'now'))
  const question = rowKey(row('s1', 'question', asked))
  const finished = rowKey(row('s1', 'finished', asked))
  expect(permission).toBe('s1/permission/s1-request')
  expect(question).toBe('s1/question/wait')
  expect(finished).toBe(`s1/finished/${asked}`)
  expect(questionRef({ id: 'q/1' }, undefined)).toBe('reply/q/1')
  expect(questionRef({ id: 'q/1' }, 'Waiting')).toBe('wait')
  expect(questionRef(undefined, '')).toBeNull()
  const sessions = [{ id: 's1', lastActiveAt: asked }]
  const later = [{ id: 's1', lastActiveAt: '2026-11-16T10:01:00Z' }]
  const open = new Set(['s1-request'])
  const asks = new Map([['s1', 'wait']])
  expect(cardOpen(permission, sessions, open, asks)).toBe(true)
  expect(cardOpen(permission, sessions, new Set(), asks)).toBe(false)
  expect(cardOpen(question, later, open, asks)).toBe(true)
  expect(cardOpen(question, sessions, open, new Map([['s1', 'reply/q/1']]))).toBe(false)
  expect(cardOpen('s1/question/reply/q/1', sessions, open, new Map([['s1', 'reply/q/1']]))).toBe(
    true
  )
  expect(cardOpen(question, sessions, open, new Map())).toBe(false)
  expect(cardOpen(question, [], open, asks)).toBe(false)
  expect(cardOpen(finished, sessions, open, asks)).toBe(true)
  expect(cardOpen(finished, later, open, asks)).toBe(false)
})

it('Hide takes a result off Needs you until the session stops again', () => {
  const finished = row('done', 'finished', '2026-11-16T10:00:00Z')
  const stopped = row('broke', 'stopped', '2026-11-16T10:01:00Z')
  const asking = row('asks', 'question', '2026-11-16T10:02:00Z')
  const sessions = [
    { id: 'done', lastActiveAt: finished.since },
    { id: 'broke', lastActiveAt: stopped.since },
    { id: 'gone-on', lastActiveAt: '2026-11-16T11:00:00Z' }
  ]
  const stale = resultKey({ id: 'gone-on', lastActiveAt: '2026-11-16T09:00:00Z' })
  let hidden = hideResult([stale], finished, sessions)
  expect(hidden).toEqual([resultKey(sessions[0])])
  hidden = hideResult(hidden, stopped, sessions)
  hidden = hideResult(hidden, stopped, sessions)
  expect(hidden).toEqual([resultKey(sessions[0]), resultKey(sessions[1])])

  const model = { needsYou: [asking, stopped, finished] }
  expect(visibleNeedsYou(model, hidden).needsYou).toEqual([asking])
  const again = row('done', 'finished', '2026-11-16T12:00:00Z')
  expect(visibleNeedsYou({ needsYou: [again] }, hidden).needsYou).toEqual([again])
  expect(visibleNeedsYou(model, [])).toBe(model)
})

it('only rows that were not there before are new', () => {
  expect(arrivals(new Set(['a']), ['a', 'b'])).toEqual(new Set(['b']))
})

it('keeps hidden pull requests when a session result is hidden', () => {
  const sessions = [{ id: 'done', lastActiveAt: '2026-11-16T10:00:00Z' }]
  const pull = 'pr:shop#7@abc/review'
  expect(hideResult([pull], row('done', 'finished', '2026-11-16T10:00:00Z'), sessions)).toEqual([
    pull,
    resultKey(sessions[0])
  ])
})

it('puts pull requests after errors and before finished work, oldest first', () => {
  const stopped = row('stopped', 'stopped', '2026-11-16T10:04:00Z')
  const done = row('done', 'finished', '2026-11-16T09:00:00Z')
  const pullRow = (since: string): PullRow => ({
    key: since,
    space,
    taskId: 'task',
    title: 'Checkout',
    pull: pullOf(),
    wait: { kind: 'review' },
    since
  })
  const late = pullRow('2026-11-16T11:00:00Z')
  const early = pullRow('2026-11-16T08:00:00Z')
  expect(resultsInOrder([stopped, done], [late, early])).toEqual([
    { kind: 'session', row: stopped },
    { kind: 'pull', row: early },
    { kind: 'pull', row: late },
    { kind: 'session', row: done }
  ])
})
