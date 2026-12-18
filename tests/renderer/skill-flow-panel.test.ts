import { describe, expect, it } from 'vitest'
import { panelView } from '../../src/renderer/src/skill-flow-panel'
import type { WorkChecks, WorkRemark } from '../../src/shared/types'
import { TESTS_ONLY_STEP } from '../../src/shared/work-step'
import { doneItem, workItem, workOf } from '../fixtures/work-item'

const remark = (id: string, patch: Partial<WorkRemark> = {}): WorkRemark => ({
  id,
  text: `Remark ${id}`,
  important: false,
  outside: false,
  outcome: 'fixed',
  dismissed: false,
  ...patch
})

describe('the Skill flow panel', () => {
  it('lists open items by name with a plain status, then unchecked changes and the done total', () => {
    const view = panelView(
      workOf(
        [
          workItem({ ticket: 'ENG-20' }),
          workItem({ id: 'W2', title: 'Session names follow the ticket', state: 'building' }),
          doneItem({ id: 'W3', counts: { found: 4, outside: 0, applied: 3, rejected: 1 } }),
          doneItem({ id: 'W4', counts: { found: 2, outside: 0, applied: 2, rejected: 0 } })
        ],
        { unchecked: ['src/a.ts', 'src/b.ts'] }
      ),
      undefined
    )
    expect(view.open.map(({ id, title, status, ticket }) => [id, title, status, ticket])).toEqual([
      ['W1', 'Add a dark theme', 'Checking · step 3 of 3', 'ENG-20'],
      ['W2', 'Session names follow the ticket', 'Being built', undefined]
    ])
    expect(view.counts).toBe('2 open · 2 done')
    expect(view.unchecked).toEqual(['src/a.ts', 'src/b.ts'])
    expect(view.done).toEqual({ label: '2 done', summary: '6 remarks · 5 fixed' })
  })

  it('has no unchecked or done rows when there are none', () => {
    const view = panelView(workOf([workItem()]), undefined)
    expect(view.unchecked).toEqual([])
    expect(view.done).toBeNull()
  })

  it('keeps a done item with an important remark declined open', () => {
    const view = panelView(workOf([doneItem({ importantDeclined: 1 })]), undefined)
    expect(view.open.map(({ id }) => id)).toEqual(['W1'])
    expect(view.done).toBeNull()
  })

  it('shows one row per skill with remarks, fixed and declined counted from the remarks', () => {
    const item = workItem({
      steps: [
        { skill: 'alpha', status: 'passed', findings: 3 },
        { skill: 'beta', status: 'self-check', findings: 0 },
        { skill: 'gamma', status: 'waiting', findings: 0 }
      ],
      fixes: 'passed'
    })
    const checks: WorkChecks = {
      W1: [
        {
          skill: 'alpha',
          remarks: [remark('F1'), remark('F2'), remark('F3', { outcome: 'declined', reason: 'No' })]
        },
        { skill: 'beta', remarks: [] }
      ]
    }
    const [open] = panelView(workOf([item]), checks).open
    expect(open.rows).toEqual([
      {
        name: 'alpha',
        state: 'done',
        selfCheck: false,
        summary: '3 remarks · 2 fixed · 1 declined',
        remarks: checks.W1[0].remarks
      },
      { name: 'beta', state: 'done', selfCheck: true, summary: 'no remarks', remarks: [] },
      { name: 'gamma', state: 'running', selfCheck: false, summary: 'running…', remarks: [] },
      { name: 'Fixes', state: 'done', selfCheck: false, summary: 'done', remarks: [] }
    ])
  })

  it('names a tests-only step and keeps its remarks after what it checked', () => {
    const item = workItem({ steps: [{ skill: TESTS_ONLY_STEP, status: 'passed', findings: 1 }] })
    const checks: WorkChecks = { W1: [{ skill: TESTS_ONLY_STEP, remarks: [remark('F1')] }] }
    expect(panelView(workOf([item]), checks).open[0].rows[0]).toMatchObject({
      name: 'Tests only',
      state: 'done',
      summary: 'checked that the tests still check the same · 1 remark · 1 fixed'
    })
  })

  it('falls back to the remark count before the remarks are read', () => {
    const item = workItem({ steps: [{ skill: 'alpha', status: 'passed', findings: 1 }] })
    expect(panelView(workOf([item]), undefined).open[0].rows[0].summary).toBe('1 remark')
  })

  it('shows waiting steps and the fixes as coming after the checks', () => {
    const item = workItem({ state: 'building' })
    const rows = panelView(workOf([item]), undefined).open[0].rows
    expect(rows.map(({ name, state, summary }) => [name, state, summary])).toEqual([
      ['alpha', 'done', 'no remarks'],
      ['beta', 'done', 'no remarks'],
      ['gamma', 'waiting', 'waiting'],
      ['Fixes', 'waiting', 'after the checks']
    ])
  })

  it('leaves the fixes row out once the checks found nothing to fix', () => {
    const allIn = workItem({ steps: [{ skill: 'alpha', status: 'passed', findings: 0 }] })
    expect(panelView(workOf([allIn]), undefined).open[0].rows.map(({ name }) => name)).toEqual([
      'alpha'
    ])
  })

  it('shows a fix step waiting for decisions', () => {
    const item = workItem({
      steps: [{ skill: 'alpha', status: 'passed', findings: 1 }],
      fixes: 'waiting'
    })
    const fixes = panelView(workOf([item]), undefined).open[0].rows.at(-1)
    expect(fixes).toMatchObject({
      name: 'Fixes',
      state: 'running',
      summary: 'waiting for decisions'
    })
  })

  it('puts Worth a look on the item that needs it', () => {
    const item = workItem({ importantDeclined: 1 })
    const checks: WorkChecks = {
      W1: [
        {
          skill: 'alpha',
          remarks: [remark('F1', { important: true, outcome: 'declined', reason: 'Not yet' })]
        }
      ]
    }
    expect(
      panelView(workOf([item, workItem({ id: 'W2' })]), checks).open.map((i) => i.look.length)
    ).toEqual([1, 0])
  })
})
