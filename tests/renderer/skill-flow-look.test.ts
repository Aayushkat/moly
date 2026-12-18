import { describe, expect, it } from 'vitest'
import { dotReason, worthALook } from '../../src/renderer/src/skill-flow-look'
import type { WorkRemark, WorkStepChecks } from '../../src/shared/types'
import { doneItem, workItem, workOf } from '../fixtures/work-item'

const remark = (patch: Partial<WorkRemark> = {}): WorkRemark => ({
  id: 'F1',
  text: 'A deleted space reopens and breaks the board.',
  important: true,
  outside: false,
  outcome: 'declined',
  reason: 'Spaces are never fully deleted yet.',
  dismissed: false,
  ...patch
})
const step = (...remarks: WorkRemark[]): WorkStepChecks[] => [{ skill: 'alpha', remarks }]

describe('Worth a look', () => {
  it('says nothing for an item that only has work left', () => {
    expect(worthALook(workItem(), step(remark({ outcome: null, reason: undefined })))).toEqual([])
    expect(worthALook(workItem({ state: 'building' }), undefined)).toEqual([])
  })

  it('lists a declined important remark with the agent’s reason', () => {
    expect(worthALook(doneItem({ importantDeclined: 1 }), step(remark()))).toEqual([
      {
        kind: 'declined',
        finding: 'F1',
        remark: 'A deleted space reopens and breaks the board.',
        reason: 'Spaces are never fully deleted yet.'
      }
    ])
  })

  it('leaves out declined remarks that are not important, dismissed, or outside the work item', () => {
    expect(
      worthALook(
        doneItem(),
        step(
          remark({ id: 'F1', important: false }),
          remark({ id: 'F2', dismissed: true }),
          remark({ id: 'F3', outside: true, outcome: null }),
          remark({ id: 'F4', outcome: 'fixed' })
        )
      )
    ).toEqual([])
  })

  it('lists a stuck item until the user dismisses it', () => {
    expect(worthALook(workItem({ state: 'stuck', nudges: 3 }), undefined)).toEqual([
      { kind: 'stuck' }
    ])
    expect(worthALook(workItem({ state: 'stuck', nudges: 3, dismissed: true }), [])).toEqual([])
  })

  it('puts the stuck note ahead of declined remarks', () => {
    const entries = worthALook(workItem({ state: 'stuck', importantDeclined: 1 }), step(remark()))
    expect(entries.map(({ kind }) => kind)).toEqual(['stuck', 'declined'])
  })
})

describe('the sidebar dot', () => {
  it('shows nothing for running or passed work, or no work at all', () => {
    expect(dotReason(undefined)).toBeNull()
    expect(dotReason(workOf([]))).toBeNull()
    expect(dotReason(workOf([workItem(), workItem({ state: 'building' }), doneItem()]))).toBeNull()
  })

  it('shows stuck', () => {
    expect(dotReason(workOf([workItem({ state: 'stuck', nudges: 3 })]))).toBe('stuck')
    expect(dotReason(workOf([workItem({ state: 'stuck', dismissed: true })]))).toBeNull()
  })

  it('shows an important remark declined', () => {
    expect(dotReason(workOf([doneItem({ importantDeclined: 1 })]))).toBe('declined')
  })

  it('shows a landed branch only while an item has steps left', () => {
    expect(dotReason(workOf([workItem()], { landed: true }))).toBe('landed')
    expect(dotReason(workOf([workItem({ state: 'building' })], { landed: true }))).toBe('landed')
    expect(dotReason(workOf([doneItem()], { landed: true }))).toBeNull()
    expect(dotReason(workOf([workItem()]))).toBeNull()
  })

  it('names the most urgent reason first', () => {
    const work = workOf([workItem({ state: 'stuck' }), doneItem({ importantDeclined: 1 })], {
      landed: true
    })
    expect(dotReason(work)).toBe('landed')
    expect(dotReason({ ...work, landed: undefined })).toBe('declined')
  })
})
