import { describe, expect, it } from 'vitest'
import { AFTER_PUSH_MS, pullNext } from '../../src/shared/orchestrator/pulls'
import type { TaskPull } from '../../src/shared/orchestrator/state'
import { pullOf } from '../fixtures/pull-request'

const pushedAt = '2026-11-16T09:00:00.000Z'
const head = 'a'.repeat(40)
const record: TaskPull = {
  number: 409,
  url: 'https://github.com/acme/shop/pull/409',
  target: 'main',
  head,
  pushedAt,
  remarks: 0,
  by: 'author'
}
const later = new Date(Date.parse(pushedAt) + AFTER_PUSH_MS)
const soon = new Date(Date.parse(pushedAt) + 1000)

describe('pullNext', () => {
  it('merges once the checks on the pushed commit pass with nothing left to fix', () => {
    expect(pullNext(record, pullOf(), soon)).toEqual({ kind: 'merge' })
  })

  it('waits while GitHub may still show the commit before the push, and while checks run', () => {
    expect(pullNext(record, pullOf({ head: 'b'.repeat(40) }), soon)).toEqual({ kind: 'wait' })
    const running = pullOf({ checks: { state: 'running', failed: 0 }, unresolved: 2 })
    expect(pullNext(record, running, later)).toEqual({ kind: 'wait' })
  })

  it('stops once GitHub shows a commit someone other than Moly pushed', () => {
    expect(pullNext(record, pullOf({ head: 'b'.repeat(40) }), later)).toEqual({ kind: 'pushed' })
  })

  it('sends failed checks, new review remarks and a conflict to the builder, all in one round', () => {
    const failing = pullOf({ checks: { state: 'failing', failed: 2 }, unresolved: 3 })
    expect(pullNext(record, failing, later)).toEqual({
      kind: 'fix',
      fixes: ['checks', 'remarks'],
      remarks: 3
    })
    const clash = pullOf({ conflict: true, checks: { state: 'running', failed: 0 } })
    expect(pullNext(record, clash, later)).toEqual({ kind: 'fix', fixes: ['conflict'], remarks: 0 })
  })

  it('does not send remarks the builder already had back again', () => {
    expect(pullNext({ ...record, remarks: 2 }, pullOf({ unresolved: 2 }), later)).toEqual({
      kind: 'merge'
    })
    expect(pullNext({ ...record, remarks: 2 }, pullOf({ unresolved: 3 }), later)).toMatchObject({
      kind: 'fix',
      fixes: ['remarks']
    })
  })

  it('gives GitHub time to queue checks before it takes a pull request as having none', () => {
    const none = pullOf({ checks: { state: 'none', failed: 0 } })
    expect(pullNext(record, none, soon)).toEqual({ kind: 'wait' })
    expect(pullNext(record, none, later)).toEqual({ kind: 'merge' })
  })

  it('stops for a review a person has to give, and finds a pull request no longer open', () => {
    expect(pullNext(record, pullOf({ review: 'required' }), later)).toEqual({ kind: 'review' })
    expect(pullNext(record, pullOf({ review: 'changes-requested' }), later)).toEqual({
      kind: 'review'
    })
    expect(pullNext(record, pullOf({ review: 'approved' }), later)).toEqual({ kind: 'merge' })
    expect(pullNext(record, undefined, later)).toEqual({ kind: 'gone' })
  })
})
