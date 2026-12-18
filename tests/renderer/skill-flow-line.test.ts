import { describe, expect, it } from 'vitest'
import { flowLine } from '../../src/renderer/src/skill-flow-line'
import { doneItem, workItem, workOf } from '../fixtures/work-item'

describe('the skill flow line', () => {
  it('hides when there is no work, or every item is done and nothing needs a look', () => {
    expect(flowLine(undefined)).toBeNull()
    expect(flowLine(workOf([]))).toBeNull()
    expect(flowLine(workOf([doneItem(), doneItem({ id: 'W2' })]))).toBeNull()
  })

  it('shows an item being built with every step waiting', () => {
    const building = workItem({
      state: 'building',
      steps: [
        { skill: 'alpha', status: 'waiting', findings: 0 },
        { skill: 'beta', status: 'waiting', findings: 0 }
      ]
    })
    expect(flowLine(workOf([building]))).toEqual({
      title: 'Add a dark theme',
      pips: ['waiting', 'waiting'],
      step: null,
      notes: []
    })
  })

  it('shows the step being checked, the others being built and the unchecked changes', () => {
    const checking = workItem({
      fixes: 'waiting',
      counts: { found: 1, outside: 0, applied: 0, rejected: 0 }
    })
    const line = flowLine(
      workOf(
        [
          checking,
          workItem({ id: 'W2', state: 'building' }),
          workItem({ id: 'W3', state: 'building' })
        ],
        {
          unchecked: ['a.ts', 'b.ts']
        }
      )
    )
    expect(line).toEqual({
      title: 'Add a dark theme',
      pips: ['passed', 'passed', 'running', 'waiting'],
      step: 'step 3 of 4',
      notes: [
        { text: '2 more being built', tone: 'quiet' },
        { text: '2 unchecked changes', tone: 'warn' }
      ]
    })
  })

  it('counts other items in checking apart from those being built', () => {
    const line = flowLine(
      workOf([workItem(), workItem({ id: 'W2' }), workItem({ id: 'W3', state: 'building' })])
    )
    expect(line?.notes).toEqual([
      { text: '1 more being checked', tone: 'quiet' },
      { text: '1 more being built', tone: 'quiet' }
    ])
  })

  it('marks a self-check step and counts steps without the fix step when there are no fixes', () => {
    const item = workItem({
      steps: [
        { skill: 'alpha', status: 'self-check', findings: 0 },
        { skill: 'beta', status: 'waiting', findings: 0 }
      ]
    })
    expect(flowLine(workOf([item]))).toMatchObject({
      pips: ['self-check', 'running'],
      step: 'step 2 of 2'
    })
  })

  it('shows the fix step running once every check is in', () => {
    const item = workItem({
      steps: [{ skill: 'alpha', status: 'passed', findings: 1 }],
      fixes: 'waiting'
    })
    expect(flowLine(workOf([item]))).toMatchObject({
      pips: ['passed', 'running'],
      step: 'step 2 of 2'
    })
  })

  it('says how often a stuck item was nudged, ahead of items still being checked', () => {
    const stuck = workItem({ id: 'W2', title: 'Fix login button', state: 'stuck', nudges: 3 })
    expect(flowLine(workOf([workItem(), stuck]))).toEqual({
      title: 'Fix login button',
      pips: ['passed', 'passed', 'waiting'],
      step: null,
      notes: [
        { text: 'stuck, nudged 3 times', tone: 'warn' },
        { text: '1 more being checked', tone: 'quiet' }
      ]
    })
  })

  it('does not call a dismissed stuck item stuck', () => {
    const stuck = workItem({ state: 'stuck', nudges: 3, dismissed: true })
    expect(flowLine(workOf([stuck]))?.notes).toEqual([])
    expect(flowLine(workOf([workItem(), stuck]))?.title).toBe('Add a dark theme')
  })

  it('shows a done item with an important remark declined, in red', () => {
    const item = doneItem({
      steps: [
        { skill: 'alpha', status: 'passed', findings: 5 },
        { skill: 'beta', status: 'passed', findings: 6 }
      ],
      fixes: 'passed',
      counts: { found: 11, outside: 0, applied: 8, rejected: 3 },
      importantDeclined: 1
    })
    expect(flowLine(workOf([item]))).toEqual({
      title: 'Add a dark theme',
      pips: ['passed', 'passed', 'passed'],
      step: null,
      notes: [
        { text: '11 remarks · 8 fixed', tone: 'quiet' },
        { text: '1 important remark declined', tone: 'err' }
      ]
    })
    expect(flowLine(workOf([{ ...item, importantDeclined: 2 }]))?.notes[1].text).toBe(
      '2 important remarks declined'
    )
  })

  it('shows only the unchecked changes when every item is done', () => {
    expect(flowLine(workOf([doneItem()], { unchecked: ['a.ts'] }))).toEqual({
      title: null,
      pips: [],
      step: null,
      notes: [{ text: '1 unchecked change', tone: 'warn' }]
    })
  })
})
