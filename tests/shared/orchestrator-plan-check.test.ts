import { describe, expect, it } from 'vitest'
import {
  planCheckEvents,
  planCheckOutcome,
  planDocument,
  planDocumentPath
} from '../../src/shared/orchestrator/plan-check'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState,
  type PlannedTask
} from '../../src/shared/orchestrator/state'
import type { WorkItem } from '../../src/shared/types'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-16T09:00:00.000Z'

const planned = (id: string, patch: Partial<PlannedTask> = {}): PlannedTask => ({
  id,
  title: `Task ${id}`,
  dependsOn: [],
  ...TASK_PLAN,
  ...patch
})

function counter(): () => string {
  let n = 0
  return () => `stop-${++n}`
}

function checkingState(tasks: PlannedTask[], ...more: OrchestratorEvent[]): OrchestratorState {
  const events: OrchestratorEvent[] = [
    {
      type: 'goal-added',
      at,
      goal: { id: 'g', text: 'Archive notes', source: { kind: 'words' }, urgent: false }
    },
    { type: 'planner-started', at, goalId: 'g', sessionId: 'planner' },
    { type: 'plan-checking', at, goalId: 'g', tasks, priorItem: null },
    ...more
  ]
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

const item = (
  steps: WorkItem['steps'][number]['status'][],
  fixes: WorkItem['fixes'],
  id = 'item-2'
): Pick<WorkItem, 'id' | 'steps' | 'fixes'> => ({
  id,
  steps: steps.map((status, index) => ({ skill: `s${index}`, status, findings: 0 })),
  fixes
})

describe('the outcome of a plan check', () => {
  it('is open while a check waits for its report, and stopped once no checker is on it', () => {
    expect(planCheckOutcome([item(['passed', 'waiting'], 'none')], null, false)).toBe('open')
    expect(planCheckOutcome([item(['passed', 'waiting'], 'none')], null, true)).toBe('stopped')
    expect(planCheckOutcome([], null, true)).toBe('stopped')
  })

  it('passes with every check in and no remark about the plan, and fails with any', () => {
    expect(planCheckOutcome([item(['passed', 'passed'], 'none')], null, false)).toBe('passed')
    expect(planCheckOutcome([item(['passed', 'passed'], 'waiting')], null, false)).toBe('remarks')
  })

  it('reads only a check newer than the one the planner had when the plan came in', () => {
    const earlier = item(['passed'], 'passed', 'item-1')
    expect(planCheckOutcome([earlier], 'item-1', false)).toBe('open')
    expect(planCheckOutcome([earlier, item(['passed'], 'none')], 'item-1', false)).toBe('passed')
  })
})

describe('after a plan check', () => {
  const risky = planned('a', { approach: 'Add db/migrations/0002.sql' })

  it('uses a plan that passed, stopping the tasks the author wants to be asked about', () => {
    const state = checkingState([risky, planned('b')])
    const events = planCheckEvents(state, 'g', 'passed', at, counter())
    expect(events).toMatchObject([
      { type: 'tasks-planned', goalId: 'g', tasks: [{ id: 'a' }, { id: 'b' }] },
      { type: 'stop-raised', stop: { id: 'stop-1', taskId: 'a', reason: 'database-changes' } }
    ])
    const used = events.reduce(reduceOrchestrator, state)
    expect(used.goals[0].plan).toEqual({ state: 'planned' })
    expect(used.tasks.map(({ status }) => status)).toEqual(['needs-you', 'queued'])
  })

  it('sends the first remarks back to the planner, and asks the author at the second', () => {
    const first = checkingState([planned('a')])
    expect(planCheckEvents(first, 'g', 'remarks', at, counter())).toEqual([
      { type: 'plan-check-failed', at, goalId: 'g' }
    ])
    const again = checkingState(
      [planned('a')],
      { type: 'plan-check-failed', at, goalId: 'g' },
      { type: 'planner-started', at, goalId: 'g', sessionId: 'planner-2' },
      { type: 'plan-checking', at, goalId: 'g', tasks: [planned('a')], priorItem: 'item-1' }
    )
    expect(again.goals[0].plan).toMatchObject({ state: 'checking', checkFailed: true })
    const events = planCheckEvents(again, 'g', 'remarks', at, counter())
    expect(events).toEqual([{ type: 'plan-held', at, goalId: 'g', why: 'check-failed' }])
    expect(events.reduce(reduceOrchestrator, again).goals[0].plan).toEqual({
      state: 'proposed',
      plannerSessionId: 'planner-2',
      tasks: [{ ...planned('a'), dropped: false }],
      held: 'check-failed'
    })
  })

  it('asks the author when the check could not finish, and does nothing while it runs', () => {
    const state = checkingState([planned('a')])
    expect(planCheckEvents(state, 'g', 'stopped', at, counter())).toEqual([
      { type: 'plan-held', at, goalId: 'g', why: 'check-stopped' }
    ])
    expect(planCheckEvents(state, 'g', 'open', at, counter())).toEqual([])
  })

  it('leaves a plan the author already held or approved alone', () => {
    const held = checkingState([planned('a')], {
      type: 'plan-held',
      at,
      goalId: 'g',
      why: 'author'
    })
    expect(planCheckEvents(held, 'g', 'passed', at, counter())).toEqual([])
  })
})

describe('the plan as its checkers read it', () => {
  it('lists every task with what it gives, how, its risks, its files and what it waits on', () => {
    const tasks = [
      planned('a', {
        title: 'Store notes',
        risks: ['Old notes are lost'],
        complexity: 6,
        files: ['src/notes.ts', 'src/store.ts']
      }),
      planned('b', { title: 'Show notes', dependsOn: ['a'], files: [] })
    ]
    expect(planDocument('Archive notes', tasks)).toBe(
      [
        '# Plan: Archive notes',
        '',
        '## 1. Store notes',
        '',
        'What the author sees once it is done: You see it work',
        'How: Plainly',
        'Risks: Old notes are lost',
        'Complexity: 6 of 10',
        'Files it changes: src/notes.ts, src/store.ts',
        'Waits for: nothing',
        '',
        '## 2. Show notes',
        '',
        'What the author sees once it is done: You see it work',
        'How: Plainly',
        'Risks: none',
        'Complexity: 3 of 10',
        'Files it changes: none',
        'Waits for: Store notes',
        ''
      ].join('\n')
    )
    expect(planDocumentPath('g-1')).toBe('.moly/plans/g-1.md')
  })
})
