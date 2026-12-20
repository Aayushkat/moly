import { describe, expect, it } from 'vitest'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type CheckPhase,
  type OrchestratorEvent,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'
import {
  checkStalls,
  type StallAction,
  type StallInput,
  type StallReport
} from '../../src/shared/orchestrator/stalls'
import type { Session, WorkItem } from '../../src/shared/types'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { sessionOf, taskOf } from '../fixtures/session'

const START = Date.parse('2026-11-18T01:00:00.000Z')
const at = (minutes: number): string => new Date(START + minutes * 60_000).toISOString()

const item = (patch: Partial<WorkItem> = {}): WorkItem => ({
  id: 'w1',
  title: 'Stall rules',
  state: 'checking',
  steps: [{ skill: 'lean-review', status: 'passed', findings: 2 }],
  fixes: 'waiting',
  counts: { found: 2, outside: 0, applied: 0, rejected: 0 },
  nudges: 0,
  ...patch
})

const builderOf = (patch: Partial<Session> = {}, items: WorkItem[] = []): Session =>
  sessionOf('builder', {
    taskId: 'm',
    lastActiveAt: at(0),
    work: { chain: 'builder', items, unchecked: [] },
    ...patch
  })

const checkerOf = (patch: Partial<Session> = {}): Session =>
  sessionOf('checker', {
    taskId: 'm',
    lastActiveAt: at(0),
    status: 'running',
    checker: { chain: 'builder', item: 'w1', step: 'lean-review', reminders: 0 },
    ...patch
  })

function orchestrator(
  step: 'building' | CheckPhase,
  ...later: OrchestratorEvent[]
): OrchestratorState {
  const events: OrchestratorEvent[] = [
    {
      type: 'goal-added',
      at: at(0),
      goal: { id: 'g', text: 'g', source: { kind: 'words' }, urgent: false }
    },
    {
      type: 'tasks-planned',
      at: at(0),
      goalId: 'g',
      tasks: [
        { id: 't', title: 'Stall rules', dependsOn: [], ...TASK_PLAN },
        { id: 'next', title: 'Wait for stall rules', dependsOn: ['t'], ...TASK_PLAN }
      ]
    },
    { type: 'task-started', at: at(0), taskId: 't', molyTaskId: 'm' },
    ...(step === 'building'
      ? []
      : ([
          { type: 'task-step-reached', at: at(0), taskId: 't', step: 'checking' },
          { type: 'task-checking', at: at(0), taskId: 't', phase: step }
        ] satisfies OrchestratorEvent[])),
    ...later
  ]
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

function check(
  state: OrchestratorState,
  sessions: Session[],
  minutes: number,
  extra: Partial<Pick<StallInput, 'testing' | 'watches'>> = {}
): StallReport {
  return checkStalls({
    autoCeiling: 3,
    state,
    app: {
      sessions,
      tasks: [taskOf('m', { builderSessionId: 'builder' })],
      pendingPrompts: []
    },
    testing: new Set(),
    watches: new Map(),
    now: at(minutes),
    ...extra
  })
}

const actions = (report: StallReport): StallAction[] => report.actions.map(({ action }) => action)

describe('when a running task counts as stalled', () => {
  const idle = [builderOf()]

  it('waits for 20 minutes of standing still', () => {
    expect(check(orchestrator('building'), idle, 19).actions).toEqual([])
    expect(actions(check(orchestrator('building'), idle, 20))).toHaveLength(1)
  })

  it('leaves a task whose builder works, whose checker is on it or whose tests run', () => {
    const state = orchestrator('checks')
    expect(check(state, [builderOf({ status: 'running' })], 60).actions).toEqual([])
    expect(check(state, [...idle, checkerOf()], 60).actions).toEqual([])
    const testing = orchestrator('tests')
    expect(check(testing, idle, 60, { testing: new Set(['t']) }).actions).toEqual([])
  })

  it('never counts a task waiting for the author as stalled', () => {
    const asked = orchestrator('building', {
      type: 'question-asked',
      at: at(1),
      question: { id: 'q', taskId: 't', text: 'Which?', options: ['a'], suggested: 'a' }
    })
    expect(check(asked, idle, 600).actions).toEqual([])
    const stopped = orchestrator('building', {
      type: 'stop-raised',
      at: at(1),
      stop: { id: 's', taskId: 't', about: 'plan', reason: 'payments', text: 'Pay?' }
    })
    expect(check(stopped, idle, 600).actions).toEqual([])
    const asking = [builderOf({ operatorWait: { count: 1, signalled: true } })]
    expect(check(orchestrator('building'), asking, 600).actions).toEqual([])
  })

  it('leaves a task only waiting for GitHub, a held one and a task not running', () => {
    expect(check(orchestrator('pull'), idle, 600).actions).toEqual([])
    const held = [
      builderOf({
        limitHit: {
          limitId: 'l',
          at: '2030-01-01T00:00:00.000Z',
          window: null,
          resetsAt: at(900),
          estimated: false,
          error: ''
        }
      })
    ]
    expect(check(orchestrator('building'), held, 600).actions).toEqual([])
    const stuck = orchestrator('building', {
      type: 'task-stuck',
      kind: 'other',
      at: at(1),
      taskId: 't'
    })
    expect(check(stuck, idle, 600).actions).toEqual([])
  })
})

describe('how a stalled task is moved on', () => {
  it('reminds the builder of undecided remarks, naming the work item', () => {
    const sessions = [builderOf({}, [item()])]
    expect(actions(check(orchestrator('checks'), sessions, 30))).toEqual([
      { kind: 'remind-remarks', item: 'Stall rules' }
    ])
  })

  it('clears the case of a builder that answered one of two matching sets of remarks', () => {
    const half = item({ counts: { found: 4, outside: 0, applied: 2, rejected: 0 } })
    expect(actions(check(orchestrator('checks'), [builderOf({}, [half])], 30))).toEqual([
      { kind: 'remind-remarks', item: 'Stall rules' }
    ])
    const decided = item({ counts: { found: 4, outside: 1, applied: 2, rejected: 1 } })
    expect(actions(check(orchestrator('checks'), [builderOf({}, [decided])], 30))).toEqual([
      { kind: 'restart-checks' }
    ])
  })

  it('starts the checks again when no checker is on them', () => {
    expect(actions(check(orchestrator('checks'), [builderOf()], 30))).toEqual([
      { kind: 'restart-checks' }
    ])
  })

  it('replaces errored checkers and keeps their cause when two tries did not move the task', () => {
    const state = orchestrator('checks')
    const sessions = [builderOf(), checkerOf({ status: 'error' })]
    const first = check(state, sessions, 30)
    expect(actions(first)).toEqual([{ kind: 'replace-checkers' }])
    const second = check(state, sessions, 50, { watches: first.watches })
    expect(actions(second)).toEqual([{ kind: 'replace-checkers' }])
    expect(actions(check(state, sessions, 70, { watches: second.watches }))).toEqual([
      { kind: 'put-aside', after: 'replace-checkers' }
    ])
  })

  it('reminds the builder of undecided remarks before replacing errored checkers', () => {
    expect(
      actions(
        check(orchestrator('checks'), [builderOf({}, [item()]), checkerOf({ status: 'error' })], 30)
      )
    ).toEqual([{ kind: 'remind-remarks', item: 'Stall rules' }])
  })

  it('does not use another task’s errored checker to explain a stall', () => {
    expect(
      actions(
        check(
          orchestrator('checks'),
          [builderOf(), checkerOf({ taskId: 'other', status: 'error' })],
          30
        )
      )
    ).toEqual([{ kind: 'restart-checks' }])
  })

  it('runs the tests again when they did not start or broke off', () => {
    expect(actions(check(orchestrator('tests'), [builderOf()], 30))).toEqual([
      { kind: 'rerun-tests' }
    ])
  })

  it('tells a builder that stopped mid-work to carry on', () => {
    const quit = [builderOf({ quitWork: ['x'] })]
    expect(actions(check(orchestrator('building'), quit, 30))).toEqual([
      { kind: 'continue-builder' }
    ])
    const half = [builderOf({}, [item({ state: 'building', fixes: 'none' })])]
    expect(actions(check(orchestrator('fixing'), half, 30))).toEqual([{ kind: 'continue-builder' }])
  })

  it('asks the builder once what is left when no rule explains the stall', () => {
    const done = [builderOf({}, [item({ state: 'done', fixes: 'none' })])]
    const state = orchestrator('building')
    const first = check(state, done, 30)
    expect(actions(first)).toEqual([{ kind: 'ask-why' }])
    expect(first.watches.get('t')).toMatchObject({ tries: 1, last: 'ask-why' })
    const again = check(state, done, 50, { watches: first.watches })
    expect(actions(again)).toEqual([{ kind: 'put-aside', after: 'ask-why' }])
  })
})

describe('putting a task aside', () => {
  const sessions = [builderOf({}, [item()])]
  const state = orchestrator('checks')

  it('waits another 20 minutes after a try, and keeps count of the tries', () => {
    const first = check(state, sessions, 30)
    const watches = first.watches
    expect(check(state, sessions, 49, { watches }).actions).toEqual([])
    const second = check(state, sessions, 50, { watches })
    expect(actions(second)).toEqual([{ kind: 'remind-remarks', item: 'Stall rules' }])
    expect(second.watches.get('t')?.tries).toBe(2)
  })

  it('puts it aside after two tries with no movement', () => {
    const second = check(state, sessions, 50, { watches: check(state, sessions, 30).watches })
    const third = check(state, sessions, 70, { watches: second.watches })
    expect(actions(third)).toEqual([{ kind: 'put-aside', after: 'remind-remarks' }])
    expect(third.watches.has('t')).toBe(false)
  })

  it('keeps the tries while the builder works on a reminder and then stops without movement', () => {
    const first = check(state, sessions, 30)
    const working = [builderOf({ status: 'running', lastActiveAt: at(35) }, [item()])]
    const during = check(state, working, 40, { watches: first.watches })
    expect(during.watches.get('t')?.tries).toBe(1)
    const stopped = [builderOf({ lastActiveAt: at(45) }, [item()])]
    expect(check(state, stopped, 64, { watches: during.watches }).actions).toEqual([])
    expect(actions(check(state, stopped, 65, { watches: during.watches }))).toEqual([
      { kind: 'remind-remarks', item: 'Stall rules' }
    ])
  })

  it('starts the count over when the task moved', () => {
    const first = check(state, sessions, 30)
    const second = check(state, sessions, 50, { watches: first.watches })
    const moved = [
      builderOf({ lastActiveAt: at(55) }, [
        item({ counts: { found: 2, outside: 0, applied: 1, rejected: 0 } })
      ])
    ]
    const after = check(state, moved, 75, { watches: second.watches })
    expect(actions(after)).toEqual([{ kind: 'remind-remarks', item: 'Stall rules' }])
    expect(after.watches.get('t')?.tries).toBe(1)
  })

  it('does not take a turn of the builder for movement', () => {
    const first = check(state, sessions, 30)
    const turn = [builderOf({ lastActiveAt: at(35) }, [item()])]
    expect(first.watches.get('t')?.mark).toBe(
      check(state, turn, 60, { watches: first.watches }).watches.get('t')?.mark
    )
  })
})

describe('when the whole queue has stopped', () => {
  const sessions = [builderOf({}, [item()])]
  const state = orchestrator('checks')

  it('tells the waiting and stalled titles once nothing started for 30 minutes', () => {
    expect(check(state, sessions, 29).queue).toBeNull()
    expect(check(state, sessions, 30).queue).toEqual({
      waiting: ['Wait for stall rules'],
      stalled: ['Stall rules']
    })
  })

  it('counts the place a stalled task holds as free', () => {
    const full = { ...state, settings: { ...state.settings, tasksAtOnce: 1 } }
    expect(check(full, sessions, 90).queue).toMatchObject({ stalled: ['Stall rules'] })
  })

  it('stays quiet while the places are full of working tasks', () => {
    const full = { ...state, settings: { ...state.settings, tasksAtOnce: 1 } }
    expect(check(full, [builderOf({ status: 'running' })], 90).queue).toBeNull()
  })

  it('keeps naming a stalled task between its tries', () => {
    const first = check(state, sessions, 30)
    expect(check(state, sessions, 40, { watches: first.watches }).queue).not.toBeNull()
  })

  it('stays quiet when nothing waits for a stalled task', () => {
    const healthy = [builderOf({ status: 'running' })]
    expect(check(state, healthy, 90).queue).toBeNull()
  })

  it('still names a task put aside as the one the others wait for', () => {
    const aside = orchestrator('checks', { type: 'task-put-aside', at: at(40), taskId: 't' })
    expect(check(aside, sessions, 90).queue).toEqual({
      waiting: ['Wait for stall rules'],
      stalled: ['Stall rules']
    })
  })
})
