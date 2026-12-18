import { CODEX_RUN, OPUS_RUN, SONNET_RUN } from '../../src/shared/orchestrator/builders'
import { describe, expect, it } from 'vitest'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  freeSlots,
  heldBy,
  roomOnThisMac,
  roomToResume,
  tasksToStart
} from '../../src/shared/orchestrator/queue'
import { t } from '../../src/renderer/src/strings/t'
import { mergesOnItsOwn } from '../../src/shared/orchestrator/merging'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState,
  type PlannedTask
} from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-16T09:00:00.000Z'

function apply(state: OrchestratorState, ...events: OrchestratorEvent[]): OrchestratorState {
  return events.reduce(reduceOrchestrator, state)
}

function goal(id: string, urgent = false): OrchestratorEvent {
  return { type: 'goal-added', at, goal: { id, text: id, source: { kind: 'words' }, urgent } }
}

function planned(goalId: string, ...tasks: PlannedTask[]): OrchestratorEvent {
  return { type: 'tasks-planned', at, goalId, tasks }
}

const task = (id: string, dependsOn: string[] = []): PlannedTask => ({
  id,
  title: id,
  dependsOn,
  ...TASK_PLAN
})
const started = (taskId: string): OrchestratorEvent => ({
  type: 'task-started',
  at,
  taskId,
  molyTaskId: `worktree-${taskId}`
})
const reached = (taskId: string, step: 'checking' | 'ready' | 'merged'): OrchestratorEvent => ({
  type: 'task-step-reached',
  at,
  taskId,
  step
})
const putAside = (taskId: string): OrchestratorEvent => ({
  type: 'task-put-aside',
  at,
  taskId
})
const resumed = (taskId: string): OrchestratorEvent => ({ type: 'task-resumed', at, taskId })
const ids = (state: OrchestratorState, room = Infinity): string[] =>
  tasksToStart(state, room, 3).map(({ id }) => id)

describe('a new orchestrator', () => {
  it('has the default settings and no session', () => {
    const state = newOrchestrator('project-1', [])
    expect(state.settings).toEqual({
      autopilot: 'full',
      mergeOnItsOwn: false,
      sendEachTask: false,
      takesWorkFrom: 'ready-for-agents',
      linearLabel: 'Ready for agents',
      tasksAtOnce: 'auto',
      decideQuestionsAfterMinutes: 240,
      quietHours: { from: '22:00', to: '08:00' },
      alwaysAskBefore: ['deleting-data', 'database-changes', 'payments', 'access', 'secrets'],
      planChecks: null,
      taskChecks: null,
      recheckAfterFixes: 'changes',
      runAllTests: 'stops-and-every-10',
      testsPerTask: 'own',
      taskTestCommand: null,
      fullRunCommand: null,
      setupCommand: null,
      watchStalls: true,
      selfUpdate: false,
      fastMode: null,
      goalLimitUsd: null,
      dayLimitUsd: null,
      showCost: false,
      whoReviews: { agent: 'claude', model: null, effort: null },
      whoBuilds: {
        levels: [
          { ...CODEX_RUN, upTo: 4 },
          { ...SONNET_RUN, upTo: 6 },
          { ...OPUS_RUN, upTo: 10 }
        ],
        planner: OPUS_RUN
      }
    })
    expect(state.sessionId).toBeNull()
    expect([state.goals, state.tasks, state.questions, state.stops, state.log]).toEqual([
      [],
      [],
      [],
      [],
      []
    ])
  })

  it('merges into main on its own only on full autopilot with the switch on', () => {
    const { settings } = newOrchestrator('project-1', [])
    expect(mergesOnItsOwn(settings)).toBe(false)
    expect(mergesOnItsOwn({ ...settings, mergeOnItsOwn: true })).toBe(true)
    expect(mergesOnItsOwn({ ...settings, mergeOnItsOwn: true, autopilot: 'ask-me' })).toBe(false)
  })
})

describe('reduceOrchestrator', () => {
  it('leaves the state it was given untouched and logs every event', () => {
    const before = newOrchestrator('project-1', [])
    const after = apply(before, goal('g1'), planned('g1', task('a')))
    expect(before.goals).toEqual([])
    expect(after.log.map(({ type }) => type)).toEqual(['goal-added', 'tasks-planned'])
  })

  it('plans tasks as queued in the planning step', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a'), task('b', ['a']))
    )
    expect(state.tasks).toEqual([
      {
        id: 'a',
        goalId: 'g1',
        title: 'a',
        dependsOn: [],
        molyTaskId: null,
        step: 'planning',
        status: 'queued',
        waitsUntil: null,
        ...TASK_PLAN
      },
      expect.objectContaining({ id: 'b', dependsOn: ['a'], step: 'planning', status: 'queued' })
    ])
  })

  it('moves a task through its steps', () => {
    let state = apply(newOrchestrator('p', []), goal('g1'), planned('g1', task('a')), started('a'))
    expect(state.tasks[0]).toMatchObject({
      step: 'building',
      status: 'running',
      molyTaskId: 'worktree-a'
    })
    state = apply(state, reached('a', 'checking'))
    expect(state.tasks[0]).toMatchObject({ step: 'checking', status: 'running' })
    state = apply(state, reached('a', 'ready'))
    expect(state.tasks[0]).toMatchObject({ step: 'ready', status: 'idle' })
    state = apply(state, reached('a', 'merged'))
    expect(state.tasks[0]).toMatchObject({ step: 'merged', status: 'idle' })
  })

  it('waits until a time and resumes', () => {
    const until = '2026-11-16T14:00:00.000Z'
    let state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      started('a'),
      {
        type: 'task-waits',
        at,
        taskId: 'a',
        until
      }
    )
    expect(state.tasks[0]).toMatchObject({ status: 'waits-until', waitsUntil: until })
    state = apply(state, { type: 'task-resumed', at, taskId: 'a' })
    expect(state.tasks[0]).toMatchObject({ status: 'running', waitsUntil: null })
  })

  it('puts a task aside and resumes it at the step it was on', () => {
    let state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a'), task('b')),
      started('a'),
      putAside('a'),
      putAside('b')
    )
    expect(state.tasks).toMatchObject([
      { status: 'put-aside', putAside: 'author', putAsideAt: at },
      { status: 'put-aside', putAside: 'author', putAsideAt: at }
    ])
    state = apply(state, resumed('a'), resumed('b'))
    expect(state.tasks).toMatchObject([
      { step: 'building', status: 'running' },
      { step: 'planning', status: 'queued' }
    ])
    expect(state.tasks[0].putAside).toBeUndefined()
    expect(state.tasks.every((task) => task.putAsideAt === undefined)).toBe(true)
    const later = '2026-11-19T10:00:00.000Z'
    state = apply(state, { ...putAside('a'), at: later })
    expect(state.tasks[0].putAsideAt).toBe(later)
  })

  it('puts a task aside at its step with its worktree, and resumes it there', () => {
    let state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      started('a'),
      reached('a', 'checking'),
      putAside('a')
    )
    expect(state.tasks[0]).toMatchObject({
      step: 'checking',
      status: 'put-aside',
      molyTaskId: 'worktree-a',
      check: { phase: 'tests' }
    })
    state = apply(state, resumed('a'))
    expect(state.tasks[0]).toMatchObject({
      step: 'checking',
      status: 'running',
      molyTaskId: 'worktree-a',
      check: { phase: 'tests' }
    })
  })

  it('puts aside a task that waits for a reset or for its pull request, and resumes it at that phase', () => {
    const until = '2026-11-16T14:00:00.000Z'
    let state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      started('a'),
      { type: 'task-waits', at, taskId: 'a', until },
      putAside('a')
    )
    expect(state.tasks[0]).toMatchObject({ status: 'put-aside', waitsUntil: null })
    state = apply(state, resumed('a'))
    expect(state.tasks[0]).toMatchObject({ step: 'building', status: 'running', waitsUntil: null })
    state = apply(
      state,
      reached('a', 'checking'),
      { type: 'task-checking', at, taskId: 'a', phase: 'pull' },
      putAside('a'),
      resumed('a')
    )
    expect(state.tasks[0]).toMatchObject({
      step: 'checking',
      status: 'running',
      check: { phase: 'pull' }
    })
  })

  it('keeps a task put aside when something would make it stuck', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      started('a'),
      putAside('a'),
      { type: 'task-stuck', kind: 'other', at, taskId: 'a' },
      { type: 'task-found-lost', at, taskId: 'a', missing: 'branch' }
    )
    expect(state.tasks[0]).toMatchObject({ status: 'put-aside', putAside: 'author' })
  })

  it('keeps a task put aside so through questions and stops, until it is resumed', () => {
    let state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a'), task('b')),
      started('a'),
      putAside('a'),
      putAside('b'),
      {
        type: 'question-asked',
        at,
        question: { id: 'q1', taskId: 'a', text: 'x', options: [], suggested: null }
      },
      {
        type: 'stop-raised',
        at,
        stop: { id: 's1', taskId: 'b', about: 'plan', reason: 'payments', text: 'y' }
      },
      { type: 'stop-resolved', at, stopId: 's1', approved: true }
    )
    expect(state.tasks.map(({ status }) => status)).toEqual(['put-aside', 'put-aside'])
    state = apply(state, resumed('a'), resumed('b'))
    expect(state.tasks.map(({ status }) => status)).toEqual(['needs-you', 'queued'])
    state = apply(state, putAside('a'), {
      type: 'question-answered',
      at,
      questionId: 'q1',
      answer: 'yes',
      by: 'author'
    })
    expect(state.tasks[0].status).toBe('put-aside')
  })

  it('moves a goal to another place in the order', () => {
    const state = apply(newOrchestrator('p', []), goal('g1'), goal('g2'), goal('g3'), {
      type: 'goal-moved',
      at,
      goalId: 'g3',
      index: 0
    })
    expect(state.goals.map(({ id }) => id)).toEqual(['g3', 'g1', 'g2'])
    expect(() => apply(state, { type: 'goal-moved', at, goalId: 'g1', index: 3 })).toThrow(
      t('errors.orchestrator.goalPlace', { count: 3 })
    )
  })

  it('makes a task wait for the author until every question and stop is settled', () => {
    let state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      started('a'),
      {
        type: 'question-asked',
        at,
        question: {
          id: 'q1',
          taskId: 'a',
          text: 'Where?',
          options: ['Here', 'There'],
          suggested: 'Here'
        }
      },
      {
        type: 'stop-raised',
        at,
        stop: {
          id: 's1',
          taskId: 'a',
          about: 'plan',
          reason: 'deleting-data',
          text: 'Deletes old sessions'
        }
      }
    )
    expect(state.tasks[0]?.status).toBe('needs-you')
    state = apply(state, {
      type: 'question-answered',
      at,
      questionId: 'q1',
      answer: 'Here',
      by: 'timeout'
    })
    expect(state.questions[0]?.answer).toEqual({ text: 'Here', by: 'timeout', at })
    expect(state.tasks[0]?.status).toBe('needs-you')
    state = apply(state, { type: 'stop-resolved', at, stopId: 's1', approved: true })
    expect(state.stops[0]?.resolution).toEqual({ approved: true, at })
    expect(state.tasks[0]?.status).toBe('running')
  })

  it('puts a task aside when the author keeps what a stop would change', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      {
        type: 'stop-raised',
        at,
        stop: { id: 's1', taskId: 'a', about: 'plan', reason: 'payments', text: 'x' }
      },
      { type: 'stop-resolved', at, stopId: 's1', approved: false }
    )
    expect(state.tasks[0]).toMatchObject({ step: 'planning', status: 'idle' })
  })

  it('returns an approved task that had not started to the queue', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      {
        type: 'stop-raised',
        at,
        stop: { id: 's1', taskId: 'a', about: 'plan', reason: 'secrets', text: 'x' }
      },
      { type: 'stop-resolved', at, stopId: 's1', approved: true }
    )
    expect(state.tasks[0]).toMatchObject({ step: 'planning', status: 'queued' })
  })

  it('refuses a second answer and a second resolution', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      {
        type: 'question-asked',
        at,
        question: { id: 'q1', taskId: 'a', text: 'x', options: [], suggested: null }
      },
      { type: 'question-answered', at, questionId: 'q1', answer: 'yes', by: 'author' },
      {
        type: 'stop-raised',
        at,
        stop: { id: 's1', taskId: 'a', about: 'plan', reason: 'access', text: 'x' }
      },
      { type: 'stop-resolved', at, stopId: 's1', approved: true }
    )
    expect(() =>
      reduceOrchestrator(state, {
        type: 'question-answered',
        at,
        questionId: 'q1',
        answer: 'no',
        by: 'timeout'
      })
    ).toThrow('This question was already answered')
    expect(() =>
      reduceOrchestrator(state, { type: 'stop-resolved', at, stopId: 's1', approved: false })
    ).toThrow('This stop was already settled')
  })

  it('refuses events about goals, tasks, questions and stops it does not have', () => {
    const state = newOrchestrator('p', [])
    expect(() => reduceOrchestrator(state, planned('nope', task('a')))).toThrow('Unknown goal nope')
    expect(() => reduceOrchestrator(state, started('nope'))).toThrow(
      'Unknown orchestrator task nope'
    )
    expect(() =>
      reduceOrchestrator(state, {
        type: 'question-answered',
        at,
        questionId: 'nope',
        answer: 'x',
        by: 'author'
      })
    ).toThrow('Unknown question nope')
    expect(() =>
      reduceOrchestrator(state, { type: 'stop-resolved', at, stopId: 'nope', approved: true })
    ).toThrow('Unknown stop nope')
  })

  it('refuses a dependency on a task that is not planned before it', () => {
    const state = apply(newOrchestrator('p', []), goal('g1'))
    expect(() => reduceOrchestrator(state, planned('g1', task('a', ['gone'])))).toThrow(
      'Unknown orchestrator task gone'
    )
    expect(() => reduceOrchestrator(state, planned('g1', task('a', ['b']), task('b')))).toThrow(
      'Unknown orchestrator task b'
    )
  })

  it('refuses an id the orchestrator already has', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      {
        type: 'question-asked',
        at,
        question: { id: 'q1', taskId: 'a', text: 'x', options: [], suggested: null }
      },
      {
        type: 'stop-raised',
        at,
        stop: { id: 's1', taskId: 'a', about: 'plan', reason: 'access', text: 'x' }
      }
    )
    expect(() => reduceOrchestrator(state, goal('g1'))).toThrow(
      'The orchestrator already has goal g1'
    )
    const another = apply(state, goal('g2'))
    expect(() => reduceOrchestrator(another, planned('g2', task('a')))).toThrow(
      'The orchestrator already has task a'
    )
    expect(() => reduceOrchestrator(another, planned('g2', task('b'), task('b')))).toThrow(
      'The orchestrator already has task b'
    )
    expect(() =>
      reduceOrchestrator(state, {
        type: 'question-asked',
        at,
        question: { id: 'q1', taskId: 'a', text: 'y', options: [], suggested: null }
      })
    ).toThrow('The orchestrator already has question q1')
    expect(() =>
      reduceOrchestrator(state, {
        type: 'stop-raised',
        at,
        stop: { id: 's1', taskId: 'a', about: 'plan', reason: 'payments', text: 'y' }
      })
    ).toThrow('The orchestrator already has stop s1')
  })

  it('keeps a task waiting for the author while its question is open', () => {
    const until = '2026-11-16T14:00:00.000Z'
    let state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      started('a'),
      { type: 'task-waits', at, taskId: 'a', until },
      {
        type: 'question-asked',
        at,
        question: { id: 'q1', taskId: 'a', text: 'x', options: [], suggested: null }
      }
    )
    expect(state.tasks[0]).toMatchObject({ status: 'needs-you', waitsUntil: null })
    state = apply(state, { type: 'task-resumed', at, taskId: 'a' }, reached('a', 'checking'))
    expect(state.tasks[0]).toMatchObject({ step: 'checking', status: 'needs-you' })
  })

  it('changes only the settings it is given', () => {
    const state = apply(newOrchestrator('p', []), {
      type: 'settings-changed',
      at,
      settings: { tasksAtOnce: 5, mergeOnItsOwn: true }
    })
    expect(state.settings).toMatchObject({ tasksAtOnce: 5, mergeOnItsOwn: true, autopilot: 'full' })
  })

  it('remembers the session the author opened', () => {
    const state = apply(newOrchestrator('p', []), { type: 'session-opened', at, sessionId: 's1' })
    expect(state.sessionId).toBe('s1')
  })

  it('logs that Moly ran git init without changing anything else', () => {
    const before = apply(newOrchestrator('p', []), goal('g1'))
    const after = apply(before, { type: 'repo-initialized', at })
    expect({ ...after, log: before.log }).toEqual(before)
    expect(after.log.at(-1)).toEqual({ type: 'repo-initialized', at })
  })

  it('keeps only the latest events in the log', () => {
    const opened = (index: number): OrchestratorEvent => ({
      type: 'session-opened',
      at,
      sessionId: `s${index}`
    })
    const full = {
      ...newOrchestrator('p', []),
      log: Array.from({ length: 1000 }, (_, i) => opened(i))
    }
    const state = apply(full, opened(1000), opened(1001))
    expect(state.log).toHaveLength(1000)
    expect(state.log[0]).toMatchObject({ sessionId: 's2' })
    expect(state.log.at(-1)).toMatchObject({ sessionId: 's1001' })
  })
})

describe('planning a goal', () => {
  const plannerStarted = (goalId: string, sessionId = 'planner'): OrchestratorEvent => ({
    type: 'planner-started',
    at,
    goalId,
    sessionId
  })
  const proposed = (goalId: string, ...tasks: PlannedTask[]): OrchestratorEvent => ({
    type: 'plan-proposed',
    at,
    goalId,
    tasks
  })

  it('waits for its planner from the moment it is added', () => {
    const state = apply(newOrchestrator('p', []), goal('g1'))
    expect(state.goals[0].plan).toEqual({ state: 'planning', plannerSessionId: null })
    expect(apply(state, plannerStarted('g1')).goals[0].plan).toEqual({
      state: 'planning',
      plannerSessionId: 'planner'
    })
  })

  it('keeps a proposed plan apart from the tasks until it is planned', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      plannerStarted('g1'),
      proposed('g1', task('a'), task('b', ['a']))
    )
    expect(state.tasks).toEqual([])
    expect(state.goals[0].plan).toEqual({
      state: 'proposed',
      plannerSessionId: 'planner',
      tasks: [
        { ...task('a'), dropped: false },
        { ...task('b', ['a']), dropped: false }
      ]
    })
    const planned_ = apply(state, planned('g1', task('a'), task('b', ['a'])))
    expect(planned_.goals[0].plan).toEqual({ state: 'planned' })
    expect(ids(planned_)).toEqual(['a'])
  })

  it('drops a proposed task, takes it back, and changes its builder', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      plannerStarted('g1'),
      proposed('g1', task('a'), task('b')),
      { type: 'plan-task-dropped', at, goalId: 'g1', taskId: 'a', dropped: true },
      { type: 'plan-task-builder-set', at, goalId: 'g1', taskId: 'b', builder: OPUS_RUN }
    )
    const plan = state.goals[0].plan
    expect(plan.state === 'proposed' && plan.tasks).toEqual([
      { ...task('a'), dropped: true },
      { ...task('b'), builder: OPUS_RUN, dropped: false }
    ])
    const kept = apply(state, {
      type: 'plan-task-dropped',
      at,
      goalId: 'g1',
      taskId: 'a',
      dropped: false
    })
    expect(kept.goals[0].plan).toMatchObject({ tasks: [{ id: 'a', dropped: false }, { id: 'b' }] })
  })

  it('goes back to its planner when the author asks for changes, and fails without a plan', () => {
    const asked = apply(
      newOrchestrator('p', []),
      goal('g1'),
      plannerStarted('g1'),
      proposed('g1', task('a')),
      { type: 'plan-changes-asked', at, goalId: 'g1', changes: 'Split it in two' }
    )
    expect(asked.goals[0].plan).toEqual({ state: 'planning', plannerSessionId: 'planner' })
    const failed = apply(asked, { type: 'plan-failed', at, goalId: 'g1', reason: 'no-plan' })
    expect(failed.goals[0].plan).toEqual({ state: 'failed', reason: 'no-plan' })
    expect(apply(failed, plannerStarted('g1', 'again')).goals[0].plan).toEqual({
      state: 'planning',
      plannerSessionId: 'again'
    })
  })

  it('refuses plan changes that do not fit where the plan is', () => {
    const planning = apply(newOrchestrator('p', []), goal('g1'), plannerStarted('g1'))
    const notPlanning = t('errors.orchestrator.notPlanning', { id: 'g1' })
    const noProposal = t('errors.orchestrator.noProposal', { id: 'g1' })
    expect(() =>
      reduceOrchestrator(planning, {
        type: 'plan-task-dropped',
        at,
        goalId: 'g1',
        taskId: 'a',
        dropped: true
      })
    ).toThrow(noProposal)
    expect(() =>
      reduceOrchestrator(planning, {
        type: 'plan-changes-asked',
        at,
        goalId: 'g1',
        changes: 'x'
      })
    ).toThrow(noProposal)
    const done = apply(planning, planned('g1', task('a')))
    expect(() => reduceOrchestrator(done, plannerStarted('g1'))).toThrow(notPlanning)
    expect(() => reduceOrchestrator(done, proposed('g1', task('b')))).toThrow(notPlanning)
    expect(() => reduceOrchestrator(done, planned('g1', task('b')))).toThrow(notPlanning)
    expect(() =>
      reduceOrchestrator(done, { type: 'plan-failed', at, goalId: 'g1', reason: 'stopped' })
    ).toThrow(notPlanning)
    const offered = apply(
      newOrchestrator('p', []),
      goal('g2'),
      plannerStarted('g2'),
      proposed('g2', task('x'))
    )
    expect(() =>
      reduceOrchestrator(offered, {
        type: 'plan-task-builder-set',
        at,
        goalId: 'g2',
        taskId: 'ghost',
        builder: OPUS_RUN
      })
    ).toThrow(t('errors.unknown.planTask', { id: 'ghost' }))
  })
})

describe('tasksToStart', () => {
  it('starts tasks in plan order up to the slots', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      goal('g2'),
      goal('g3'),
      planned('g3', task('d')),
      planned('g2', task('c')),
      planned('g1', task('a'), task('b'))
    )
    expect(ids(state)).toEqual(['a', 'b', 'c'])
  })

  it('leaves out a goal at its limit before the slots are filled', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      goal('g2'),
      planned('g1', task('a'), task('b'), task('c')),
      planned('g2', task('d'))
    )
    expect(
      tasksToStart(state, Infinity, 3, [{ limit: 'goal', goalId: 'g1' }]).map(({ id }) => id)
    ).toEqual(['d'])
    expect(tasksToStart(state, Infinity, 3, [{ limit: 'day' }])).toEqual([])
  })

  it('starts tasks sharing a code file, written differently, together and while one is building', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned(
        'g1',
        { ...task('a'), files: ['src/main/index.ts'] },
        { ...task('b'), files: ['./src//main/index.ts'] }
      )
    )
    expect(ids(state)).toEqual(['a', 'b'])
    expect(ids(state, 1)).toEqual(['a'])
    expect(ids(apply(state, started('a')))).toEqual(['b'])
  })

  it('puts the tasks of an urgent goal first', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      goal('g2'),
      planned('g1', task('a'), task('b')),
      planned('g2', task('c')),
      { type: 'goal-urgency-set', at, goalId: 'g2', urgent: true }
    )
    expect(ids(state)).toEqual(['c', 'a', 'b'])
  })

  it('holds a dependent task until the task it depends on is merged', () => {
    let state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a'), task('b', ['a']), task('c')),
      started('a')
    )
    expect(ids(state)).toEqual(['c'])
    state = apply(state, reached('a', 'checking'), reached('a', 'ready'))
    expect(ids(state)).toEqual(['c'])
    state = apply(state, reached('a', 'merged'))
    expect(ids(state)).toEqual(['b', 'c'])
  })

  it('starts the next task when a slot frees', () => {
    let state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a'), task('b'), task('c'), task('d')),
      started('a'),
      started('b'),
      started('c')
    )
    expect(ids(state)).toEqual([])
    state = apply(state, reached('b', 'ready'))
    expect(ids(state)).toEqual(['d'])
  })

  it('keeps the slot of a task that waits for the author or for a time', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a'), task('b'), task('c'), task('d')),
      { type: 'settings-changed', at, settings: { tasksAtOnce: 2 } },
      started('a'),
      started('b'),
      {
        type: 'question-asked',
        at,
        question: { id: 'q1', taskId: 'a', text: 'x', options: [], suggested: null }
      },
      { type: 'task-waits', at, taskId: 'b', until: at }
    )
    expect(ids(state)).toEqual([])
  })

  it('frees the slot of a task put aside and skips those put aside before they started', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a'), task('b'), task('c'), task('d')),
      { type: 'settings-changed', at, settings: { tasksAtOnce: 1 } },
      started('a'),
      putAside('a'),
      putAside('b'),
      putAside('c')
    )
    expect(ids(state)).toEqual(['d'])
  })

  it('frees the slot of a stuck task', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a'), task('b')),
      { type: 'settings-changed', at, settings: { tasksAtOnce: 1 } },
      started('a'),
      { type: 'task-stuck', kind: 'other', at, taskId: 'a' }
    )
    expect(ids(state)).toEqual(['b'])
  })

  it('starts every queued task under Unlimited, for the tasks at once and for the Mac', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a'), task('b'), task('c'), task('d')),
      { type: 'settings-changed', at, settings: { tasksAtOnce: null } }
    )
    expect(ids(state, roomOnThisMac(null, [state]))).toEqual(['a', 'b', 'c', 'd'])
    expect(ids(state, roomOnThisMac(2, [state]))).toEqual(['a', 'b'])
    expect(roomOnThisMac(1, [state])).toBe(1)
  })

  it('starts no more than the room the Mac has left', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a'), task('b'), task('c'))
    )
    expect(ids(state, 1)).toEqual(['a'])
    expect(ids(state, 0)).toEqual([])
  })

  it('skips a task that waits for the author before it starts', () => {
    const state = apply(newOrchestrator('p', []), goal('g1'), planned('g1', task('a'), task('b')), {
      type: 'stop-raised',
      at,
      stop: { id: 's1', taskId: 'a', about: 'plan', reason: 'deleting-data', text: 'x' }
    })
    expect(ids(state)).toEqual(['b'])
  })
})

describe('roomOnThisMac', () => {
  it('shares one ceiling among the tasks every orchestrator holds a slot for', () => {
    const building = (projectId: string, ...taskIds: string[]): OrchestratorState =>
      apply(
        newOrchestrator(projectId, []),
        goal('g1'),
        planned('g1', ...taskIds.map((id) => task(id))),
        ...taskIds.map(started)
      )
    const first = building('p1', 'a', 'b')
    const second = apply(building('p2', 'c', 'd', 'e'), {
      type: 'task-stuck',
      kind: 'other',
      at,
      taskId: 'e'
    })
    expect(roomOnThisMac(6, [first, second])).toBe(2)
    expect(roomOnThisMac(4, [first, second])).toBe(0)
    expect(ids(apply(newOrchestrator('p3', []), goal('g'), planned('g', task('x'))), 0)).toEqual([])
  })

  it('gives a full test run going one place', () => {
    const running = apply(newOrchestrator('p', []), {
      type: 'full-run-started',
      at,
      commit: 'c1'
    })
    expect(roomOnThisMac(3, [running])).toBe(2)
  })
})

describe('heldBy', () => {
  const queued = (...events: OrchestratorEvent[]): OrchestratorState =>
    apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a'), task('b')),
      { type: 'settings-changed', at, settings: { tasksAtOnce: 1 } },
      ...events
    )

  it('names the project limit before the Mac and the Mac before its memory or load', () => {
    const state = queued(started('a'))
    expect(heldBy(state, 0, 'memory', [], 3)).toBe('tasksAtOnce')
    expect(heldBy(queued(), 0, 'load', [], 3)).toBe('thisMac')
    expect(heldBy(queued(), 1, 'memory', [], 3)).toBe('memory')
    expect(heldBy(queued(), 1, 'load', [], 3)).toBe('load')
  })

  it('says nothing when the queued tasks can start or none could', () => {
    expect(heldBy(queued(), 1, null, [], 3)).toBeNull()
    expect(heldBy(apply(newOrchestrator('p', []), goal('g1')), 0, 'memory', [], 3)).toBeNull()
    expect(heldBy(queued(started('a')), 0, 'memory', [{ limit: 'day' }], 3)).toBeNull()
    const waitsOnA = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a'), task('b', ['a'])),
      {
        type: 'settings-changed',
        at,
        settings: { tasksAtOnce: 1 }
      },
      started('a')
    )
    expect(heldBy(waitsOnA, 0, 'memory', [], 3)).toBeNull()
  })

  it('names the slot limit for tasks sharing a file', () => {
    const sameFile: PlannedTask[] = ['a', 'b'].map((id) => ({ ...task(id), files: ['src/x.ts'] }))
    const sharesFiles = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', ...sameFile),
      { type: 'settings-changed', at, settings: { tasksAtOnce: 1 } },
      started('a')
    )
    expect(heldBy(sharesFiles, 0, 'memory', [], 3)).toBe('tasksAtOnce')
  })
})

describe('checking rounds', () => {
  const checking = (): OrchestratorState =>
    apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      started('a'),
      { type: 'task-checking', at, taskId: 'a', phase: 'checks' },
      { type: 'task-checking', at, taskId: 'a', phase: 'tests' }
    )
  const failed: OrchestratorEvent = { type: 'task-round-failed', at, taskId: 'a' }

  it('sends a failed round back to fixing and makes the task stuck after the third', () => {
    let state = checking()
    expect(state.tasks[0]).toMatchObject({
      step: 'checking',
      status: 'running',
      check: { phase: 'tests', failedRounds: 0, extraRounds: 0 }
    })
    state = apply(state, failed)
    expect(state.tasks[0]).toMatchObject({
      status: 'running',
      check: { phase: 'fixing', fixingTests: true }
    })
    state = apply(state, { type: 'task-checking', at, taskId: 'a', phase: 'tests' })
    expect(state.tasks[0].check?.fixingTests).toBeUndefined()
    state = apply(state, failed)
    expect(state.tasks[0]).toMatchObject({ status: 'running', check: { failedRounds: 2 } })
    state = apply(state, { type: 'task-checking', at, taskId: 'a', phase: 'tests' }, failed)
    expect(state.tasks[0]).toMatchObject({
      step: 'checking',
      status: 'stuck',
      check: { phase: 'tests', failedRounds: 3 },
      stop: { kind: 'tests-failed', at }
    })
  })

  it('gives a task out of rounds one more on Try once more, and refuses a task that is not stuck', () => {
    let state = apply(checking(), failed, failed, failed)
    expect(() => apply(checking(), { type: 'task-retried', at, taskId: 'a' })).toThrow(
      t('errors.orchestrator.notStuck', { title: 'a' })
    )
    state = apply(state, { type: 'task-retried', at, taskId: 'a' })
    expect(state.tasks[0]).toMatchObject({
      status: 'running',
      check: { phase: 'fixing', fixingTests: true, failedRounds: 3, extraRounds: 1 }
    })
    state = apply(state, failed)
    expect(state.tasks[0]).toMatchObject({ status: 'stuck', check: { failedRounds: 4 } })
  })

  it('carries a stuck task on at its step, and a stuck one that never started back to the queue', () => {
    const stuck = apply(checking(), { type: 'task-stuck', kind: 'other', at, taskId: 'a' })
    expect(apply(stuck, { type: 'task-retried', at, taskId: 'a' }).tasks[0]).toMatchObject({
      status: 'running',
      check: { phase: 'tests', extraRounds: 0 }
    })
    const unstarted = apply(newOrchestrator('p', []), goal('g1'), planned('g1', task('a')), {
      type: 'task-stuck',
      kind: 'other',
      at,
      taskId: 'a'
    })
    expect(apply(unstarted, { type: 'task-retried', at, taskId: 'a' }).tasks[0]).toMatchObject({
      step: 'planning',
      status: 'queued'
    })
  })

  it('keeps why a task is stuck only while it is stuck', () => {
    const reason = 'Grok could not start: grok not found on PATH'
    const stuck = apply(checking(), { type: 'task-stuck', kind: 'other', at, taskId: 'a', reason })
    expect(stuck.tasks[0]).toMatchObject({ status: 'stuck', stuckReason: reason })
    const left = [
      apply(stuck, { type: 'task-retried', at, taskId: 'a' }),
      apply(stuck, putAside('a')),
      apply(stuck, putAside('a'), resumed('a')),
      apply(stuck, { type: 'task-stuck', kind: 'other', at, taskId: 'a' }),
      apply(stuck, { type: 'task-found-lost', at, taskId: 'a', missing: 'branch' })
    ]
    for (const state of left) expect(state.tasks[0].stuckReason).toBeUndefined()
  })

  it('keeps what kind of stop a task is stuck on, and when, only while it is stuck', () => {
    const later = '2026-12-10T10:00:00.000Z'
    const stuck = apply(checking(), { type: 'task-stuck', kind: 'limit', at: later, taskId: 'a' })
    expect(stuck.tasks[0].stop).toEqual({ kind: 'limit', at: later })
    const lost = apply(stuck, { type: 'task-found-lost', at, taskId: 'a', missing: 'branch' })
    expect(lost.tasks[0].stop).toEqual({ kind: 'other', at })
    const left = [
      apply(stuck, { type: 'task-retried', at, taskId: 'a' }),
      apply(stuck, putAside('a')),
      apply(stuck, putAside('a'), resumed('a'))
    ]
    for (const state of left) expect(state.tasks[0].stop).toBeUndefined()
  })

  describe('automatic tries', () => {
    const stuckOnTests = (): OrchestratorState =>
      apply(checking(), failed, failed, failed, {
        type: 'task-stop-noted',
        at,
        taskId: 'a',
        main: 'abc123'
      })
    const auto = (cause: 'main-moved' | 'cleared', fromMain?: 'clean' | 'conflict') =>
      ({ type: 'task-auto-retried', at, taskId: 'a', cause, fromMain }) as const
    const author: OrchestratorEvent = { type: 'task-retried', at, taskId: 'a', byAuthor: true }

    it('notes main on the stop of a stuck task only', () => {
      expect(stuckOnTests().tasks[0].stop).toEqual({ kind: 'tests-failed', at, main: 'abc123' })
      expect(() =>
        apply(checking(), { type: 'task-stop-noted', at, taskId: 'a', main: 'abc123' })
      ).toThrow(t('errors.orchestrator.noStopToNote', { title: 'a' }))
    })

    it('counts a try, keeps its cause, and carries the task on with one more round', () => {
      const state = apply(stuckOnTests(), auto('main-moved', 'clean'))
      expect(state.tasks[0]).toMatchObject({
        status: 'running',
        autoTries: 1,
        lastAutoTry: { cause: 'main-moved', at },
        check: { phase: 'fixing', fixingTests: true, extraRounds: 1 }
      })
    })

    it('sends a conflict with main to the builder without the failed tests', () => {
      const state = apply(stuckOnTests(), auto('main-moved', 'conflict'))
      expect(state.tasks[0].check).toMatchObject({ phase: 'fixing', extraRounds: 1 })
      expect(state.tasks[0].check?.fixingTests).toBeUndefined()
    })

    it('refuses a try after two, for a task that is not stuck, and a conflict with no checks', () => {
      let state = apply(stuckOnTests(), auto('main-moved'), failed, failed)
      state = apply(state, { type: 'task-checking', at, taskId: 'a', phase: 'tests' }, failed)
      state = apply(state, auto('cleared'), failed)
      expect(state.tasks[0]).toMatchObject({ status: 'stuck', autoTries: 2 })
      expect(() => apply(state, auto('cleared'))).toThrow(
        t('errors.orchestrator.autoTriesUsed', { title: 'a' })
      )
      expect(() => apply(checking(), auto('cleared'))).toThrow(
        t('errors.orchestrator.notStuck', { title: 'a' })
      )
      const unchecked = apply(newOrchestrator('p', []), goal('g1'), planned('g1', task('a')), {
        type: 'task-stuck',
        kind: 'other',
        at,
        taskId: 'a'
      })
      expect(() => apply(unchecked, auto('main-moved', 'conflict'))).toThrow(
        t('errors.orchestrator.noCheckForConflict', { title: 'a' })
      )
      expect(apply(unchecked, auto('main-moved', 'clean')).tasks[0].autoTries).toBe(1)
    })

    it("resets the count on the author's Try once more, not on any other retry", () => {
      const tried = apply(stuckOnTests(), auto('main-moved'))
      const stuckAgain = apply(tried, failed, failed, failed)
      expect(apply(stuckAgain, { type: 'task-retried', at, taskId: 'a' }).tasks[0]).toMatchObject({
        autoTries: 1,
        lastAutoTry: { cause: 'main-moved', at }
      })
      const reset = apply(stuckAgain, author).tasks[0]
      expect(reset.autoTries).toBeUndefined()
      expect(reset.lastAutoTry).toBeUndefined()
    })
  })

  it('refuses a failed round of a task that is not checking', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      started('a')
    )
    expect(() => apply(state, failed)).toThrow(t('errors.orchestrator.notChecking', { title: 'a' }))
  })

  it('keeps the rounds of a task put aside while checking, and drops them once it moves on', () => {
    let state = apply(checking(), failed, putAside('a'))
    expect(state.tasks[0].check).toEqual({
      phase: 'fixing',
      fixingTests: true,
      failedRounds: 1,
      extraRounds: 0
    })
    state = apply(state, resumed('a'))
    expect(state.tasks[0]).toMatchObject({
      status: 'running',
      check: { phase: 'fixing', failedRounds: 1 }
    })
    state = apply(state, reached('a', 'ready'))
    expect(state.tasks[0]).toMatchObject({ step: 'ready', status: 'idle' })
    expect(state.tasks[0].check).toBeUndefined()
  })

  it('drops the last round’s test record when the next round starts', () => {
    const ran: OrchestratorEvent = {
      type: 'task-tests-ran',
      at,
      taskId: 'a',
      ran: { typecheck: true, tests: 'related', passed: false }
    }
    let state = apply(checking(), ran, failed)
    expect(state.tasks[0].tests).toMatchObject({ passed: false })
    state = apply(state, { type: 'task-checking', at, taskId: 'a', phase: 'tests' })
    expect(state.tasks[0].tests).toBeUndefined()
  })

  it('marks a task ready without tests as untested until it moves on', () => {
    let state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      started('a'),
      {
        type: 'task-step-reached',
        at,
        taskId: 'a',
        step: 'ready',
        untested: true
      }
    )
    expect(state.tasks[0]).toMatchObject({ step: 'ready', untested: true })
    state = apply(state, reached('a', 'merged'))
    expect(state.tasks[0].untested).toBeUndefined()
  })

  it('keeps the Try it address on a ready task until it moves on', () => {
    let state = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a')),
      started('a'),
      { type: 'task-step-reached', at, taskId: 'a', step: 'ready', tryAt: 'http://localhost:5173/' }
    )
    expect(state.tasks[0]).toMatchObject({ step: 'ready', tryAt: 'http://localhost:5173/' })
    state = apply(state, reached('a', 'merged'))
    expect(state.tasks[0].tryAt).toBeUndefined()
  })

  it('checks a ready task again once it took main in after a task it depends on merged', () => {
    const ready = apply(
      newOrchestrator('p', []),
      goal('g1'),
      planned('g1', task('a'), task('b', ['a'])),
      started('a'),
      started('b'),
      { type: 'task-step-reached', at, taskId: 'b', step: 'ready', untested: true }
    )
    const updated = (conflict: boolean): OrchestratorState =>
      apply(ready, { type: 'task-updated-from-main', at, taskId: 'b', dependencyId: 'a', conflict })
    expect(updated(false).tasks[1]).toEqual(
      expect.objectContaining({
        step: 'checking',
        status: 'running',
        check: { phase: 'tests', failedRounds: 0, extraRounds: 0 }
      })
    )
    expect(updated(false).tasks[1].untested).toBeUndefined()
    expect(updated(true).tasks[1].check).toMatchObject({ phase: 'fixing' })
  })
})

describe('a stalled task', () => {
  const putAside: OrchestratorEvent = {
    type: 'task-put-aside',
    at,
    taskId: 'a',
    reason: 'remind-remarks'
  }
  const building = (): OrchestratorState =>
    apply(newOrchestrator('p', []), goal('g1'), planned('g1', task('a')), started('a'))

  it('is put aside at its step with its reason, and frees its place', () => {
    const before = building()
    const state = apply(before, putAside)
    expect(state.tasks[0]).toMatchObject({
      step: 'building',
      status: 'put-aside',
      putAside: { reason: 'remind-remarks' },
      putAsideAt: at
    })
    expect(freeSlots(state, 3)).toBe(freeSlots(before, 3) + 1)
  })

  it('loses the reason once the author takes it back or it starts again', () => {
    const aside = apply(building(), putAside)
    expect(apply(aside, resumed('a')).tasks[0].putAside).toBeUndefined()
    expect(apply(aside, resumed('a'), started('a')).tasks[0].putAside).toBeUndefined()
    expect(apply(aside, started('a')).tasks[0].putAside).toBeUndefined()
  })

  it('keeps a task as it is when the timer only moves it on or tells the queue stopped', () => {
    const before = building()
    const state = apply(
      before,
      { type: 'task-stall-moved', at, taskId: 'a', action: 'ask-why', minutes: 20 },
      { type: 'queue-stopped', at, waiting: ['b'], stalled: ['a'] }
    )
    expect(state.tasks).toEqual(before.tasks)
    expect(state.log.map(({ type }) => type).slice(-2)).toEqual([
      'task-stall-moved',
      'queue-stopped'
    ])
  })

  it('refuses a stall event about a task it does not have', () => {
    expect(() => apply(building(), { ...putAside, taskId: 'zz' })).toThrow()
  })
})

describe('the project Auto ceiling', () => {
  it.each([1, 2, 4])('starts up to the live ceiling of %i', (ceiling) => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g'),
      planned('g', ...['a', 'b', 'c', 'd', 'e'].map((id) => task(id))),
      started('a')
    )
    expect(freeSlots(state, ceiling)).toBe(ceiling - 1)
    expect(tasksToStart(state, Infinity, ceiling)).toHaveLength(ceiling - 1)
    expect(tasksToStart(state, 0, ceiling)).toEqual([])
    expect(heldBy(state, Infinity, null, [], ceiling)).toBe(ceiling === 1 ? 'tasksAtOnce' : null)
    const aside = apply(state, started('b'), putAside('b'))
    expect(roomToResume(aside, aside.tasks[1], Infinity, ceiling)).toBe(ceiling > 1)
  })

  it('holds new starts when the ceiling falls below the tasks already running', () => {
    const state = apply(
      newOrchestrator('p', []),
      goal('g'),
      planned('g', task('a'), task('b'), task('c')),
      started('a'),
      started('b')
    )
    expect(tasksToStart(state, Infinity, 1)).toEqual([])
    expect(tasksToStart(state, Infinity, 3).map(({ id }) => id)).toEqual(['c'])
  })
})
