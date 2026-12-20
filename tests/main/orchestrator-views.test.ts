import { OPUS_RUN, SONNET_RUN } from '../../src/shared/orchestrator/builders'
import { describe, expect, it } from 'vitest'
import {
  goalMoveEvents,
  putAsideRefusal,
  reprioritiseEvents,
  resumeRefusal
} from '../../src/main/orchestrator/commands'
import {
  explainTask,
  goalDetail,
  STATUS_MAX_CHARS,
  findTask,
  orchestratorStatus,
  taskState,
  type Builds
} from '../../src/main/orchestrator/views'
import { TESTS_LISTED, type TestsStatus } from '../../src/main/orchestrator/tests-status'
import { MAX_MERGE_ATTEMPTS } from '../../src/shared/orchestrator/merge-queue'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import type { LiveStage, LiveTestRun, RanStage } from '../../src/shared/orchestrator/test-progress'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState,
  type OrchestratorTask,
  type PlannedTask
} from '../../src/shared/orchestrator/state'
import { t } from '../../src/renderer/src/strings/t'
import { TASK_PLAN } from '../fixtures/orchestrator'

const now = new Date(2026, 10, 16, 10, 0)
const at = now.toISOString()
const board = newOrchestrator('p', [])
const twoPm = new Date(2026, 10, 16, 14, 0).toISOString()
const ticket = { provider: 'linear' as const, id: 'ENG-7', title: 'Dark theme', url: 'u' }
const asPlanned: Builds = (task) => task.builder

function apply(...events: OrchestratorEvent[]): OrchestratorState {
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

const goal = (id: string, urgent = false): OrchestratorEvent => ({
  type: 'goal-added',
  at,
  goal: { id, text: `Goal ${id}`, source: { kind: 'words' }, urgent }
})
const plan = (goalId: string, ...ids: string[]): OrchestratorEvent => ({
  type: 'tasks-planned',
  at,
  goalId,
  tasks: ids.map((id, index) => ({
    id,
    title: `Task ${id}`,
    dependsOn: index === 0 ? [] : [ids[index - 1]],
    ...TASK_PLAN
  }))
})
const started = (taskId: string): OrchestratorEvent => ({
  type: 'task-started',
  at,
  taskId,
  molyTaskId: `wt-${taskId}`
})

const task = (patch: Partial<OrchestratorTask>): OrchestratorTask => ({
  id: 't',
  goalId: 'g',
  title: 'Add hello',
  dependsOn: [],
  molyTaskId: null,
  step: 'planning',
  status: 'queued',
  waitsUntil: null,
  ...TASK_PLAN,
  ...patch
})

describe('taskState', () => {
  it('says in a few words where a task is, and a wait only as the time it continues', () => {
    const states = [
      task({}),
      task({ step: 'building', status: 'running' }),
      task({ step: 'checking', status: 'running' }),
      task({ step: 'ready', status: 'idle' }),
      task({ step: 'merged', status: 'idle' }),
      task({ step: 'merged', status: 'idle', noChange: true }),
      task({ step: 'building', status: 'stuck' }),
      task({ step: 'building', status: 'needs-you' }),
      task({ step: 'building', status: 'waits-until', waitsUntil: twoPm }),
      task({ step: 'checking', status: 'put-aside', putAside: 'author' }),
      task({ step: 'planning', status: 'put-aside', putAside: 'merge-undone' }),
      task({ step: 'building', status: 'idle' })
    ].map((one) => taskState(board, one, now))
    expect(states).toEqual([
      'queued',
      'building',
      'checking',
      "ready for the author's Accept: merge on its own is off",
      'added to the project',
      'done · no code change needed',
      'stuck',
      'waits for the author',
      'waits, continues at 14:00',
      'put aside by the author while it was checking',
      'put aside because the author undid its merge',
      'idle'
    ])
  })

  it('tells a ready task in the merge queue from one waiting for the author', () => {
    const ready = { step: 'ready', status: 'idle', molyTaskId: 'wt' } as const
    const first = task({ id: 'a', ...ready, readyAt: '2026-11-16T09:00:00Z' })
    const second = task({ id: 'b', ...ready, readyAt: '2026-11-16T09:30:00Z' })
    const untested = task({ id: 'c', ...ready, untested: true })
    const merging = {
      ...board,
      settings: { ...board.settings, mergeOnItsOwn: true },
      tasks: [second, first, untested]
    }
    expect(taskState(merging, first, now)).toBe('ready, in merge queue (#1)')
    expect(taskState(merging, second, now)).toBe('ready, in merge queue (#2)')
    expect(taskState(merging, untested, now)).toBe(
      "ready for the author's Accept: no tests checked it"
    )
    const base = task({ id: 'x', title: 'Store notes', step: 'building', status: 'running' })
    const blocked = task({ id: 'd', ...ready, dependsOn: ['x'] })
    expect(taskState({ ...merging, tasks: [base, blocked] }, blocked, now)).toBe(
      'ready, waits for Store notes to merge first'
    )
    const noWorktree = task({ id: 'e', step: 'ready', status: 'idle', molyTaskId: null })
    expect(taskState({ ...merging, tasks: [noWorktree] }, noWorktree, now)).toBe(
      'ready, not in the merge queue yet'
    )
  })

  it('says a task under test in a merge batch is tested with the others, and a waiting half is not', () => {
    const ready = { step: 'ready', status: 'idle', molyTaskId: 'wt' } as const
    const [a, b, c] = ['a', 'b', 'c'].map((id) => task({ id, ...ready }))
    const merging = {
      ...board,
      settings: { ...board.settings, mergeOnItsOwn: true },
      tasks: [a, b, c],
      mergeBatch: { taskIds: ['a', 'b'], target: 'main', base: 'x', pending: [['c']] }
    }
    expect(taskState(merging, a, now)).toBe(
      'ready, in merge queue, tested together with 1 other task'
    )
    expect(taskState(merging, c, now)).toBe('ready, in merge queue (#3)')
    const three = {
      ...merging,
      mergeBatch: { ...merging.mergeBatch, taskIds: ['a', 'b', 'c'], pending: [] }
    }
    expect(taskState(three, c, now)).toBe(
      'ready, in merge queue, tested together with 2 other tasks'
    )
  })

  it('names the day of a wait that ends on another day', () => {
    const later = new Date(2026, 10, 18, 9, 30).toISOString()
    expect(taskState(board, task({ status: 'waits-until', waitsUntil: later }), now)).toBe(
      'waits, continues at Nov 18, 09:30'
    )
  })
})

const summary = (
  id: string
): { id: string; title: string; complexity: number; builder: string } => ({
  id,
  title: `Task ${id}`,
  complexity: 3,
  builder: 'Codex'
})

describe('orchestratorStatus', () => {
  it('caps a board with 100 finished and 10 live goals, preserving actions and queue order', () => {
    const state = apply(...Array.from({ length: 110 }, (_, i) => goal(String(i))))
    state.goals.slice(0, 100).forEach((goal) => {
      goal.finishedAt = at
    })
    state.tasks = state.goals.flatMap((goal) =>
      Array.from({ length: 30 }, (_, i) =>
        task({
          id: goal.id + '-' + i,
          goalId: goal.id,
          title: 'x'.repeat(200)
        })
      )
    )
    state.questions = [
      {
        id: 'q',
        askedAt: at,
        taskId: '109-0',
        text: 'Which?',
        options: [],
        suggested: null,
        answer: null
      }
    ]
    state.sent = [
      {
        number: 7,
        url: 'https://example.com/7',
        taskIds: ['109-0'],
        branch: 'ship',
        remarks: 0,
        failedRounds: 0,
        target: 'main',
        head: 'h',
        pushedAt: at
      }
    ]
    const status = orchestratorStatus(state, now, asPlanned)
    expect(JSON.stringify(status).length).toBeLessThanOrEqual(STATUS_MAX_CHARS)
    expect(status.goals.length).toBeGreaterThan(0)
    expect(status.goals.map(({ id }) => id)).toEqual(
      state.goals.slice(100, 100 + status.goals.length).map(({ id }) => id)
    )
    expect(status.omitted).toBe(
      t('orchestrator.agent.statusOmitted', {
        count: 10 - status.goals.length
      })
    )
    expect(status.waitingForTheAuthor).toEqual([{ task: '109-0', question: 'Which?' }])
    expect(status.pullRequests).toMatchObject([{ number: 7, tasks: ['109-0'] }])
    expect(state.goals).toHaveLength(110)
    expect(goalDetail(state, '109', now, asPlanned).tasks).toHaveLength(30)
  })

  it('caps even the recent finished list when there are no live goals', () => {
    const state = apply(...Array.from({ length: 200 }, (_, i) => goal(String(i))))
    state.goals.forEach((goal) => {
      goal.finishedAt = at
      goal.text = 'x'.repeat(300)
    })
    const status = orchestratorStatus(state, now, asPlanned)
    expect(JSON.stringify(status).length).toBeLessThanOrEqual(STATUS_MAX_CHARS)
    expect(status.omitted).toBeDefined()
    expect(status.finished.total).toBe(200)
  })

  it('summarises finished history while keeping goals awaiting their summary in full', () => {
    const state = apply(goal('live'), goal('recent'), goal('old'))
    state.goals[1].finishedAt = now.toISOString()
    state.goals[2].finishedAt = new Date(now.getTime() - 49 * 3600000).toISOString()
    const status = orchestratorStatus(state, now, asPlanned)
    expect(status.goals.map(({ id }) => id)).toEqual(['live'])
    expect(status.finished).toEqual({
      total: 2,
      dropped: 0,
      recent: [{ id: 'recent', text: 'Goal recent' }]
    })
  })

  it('lists every goal in queue order with its tasks, what waits for the author and the settings', () => {
    const state = apply(
      goal('g1'),
      goal('g2'),
      plan('g1', 'a', 'b'),
      plan('g2', 'c'),
      { type: 'goal-urgency-set', at, goalId: 'g2', urgent: true },
      started('a'),
      { type: 'task-waits', at, taskId: 'a', until: twoPm },
      {
        type: 'question-asked',
        at,
        question: { id: 'q', taskId: 'c', text: 'Which?', options: [], suggested: null }
      }
    )
    expect(orchestratorStatus(state, now, asPlanned)).toEqual({
      autopilot: { level: 'full', mergesOnItsOwn: false, tasksAtOnce: 'auto' },
      goals: [
        {
          id: 'g2',
          text: 'Goal g2',
          urgent: true,
          plan: 'planned',
          tasks: [{ ...summary('c'), step: 'planning', state: 'waits for the author' }]
        },
        {
          id: 'g1',
          text: 'Goal g1',
          urgent: false,
          plan: 'planned',
          tasks: [
            { ...summary('a'), step: 'building', state: 'waits, continues at 14:00' },
            { ...summary('b'), step: 'planning', state: 'queued', after: ['a'] }
          ]
        }
      ],
      finished: { total: 0, dropped: 0, recent: [] },
      waitingForTheAuthor: [{ task: 'c', question: 'Which?' }],
      pullRequests: [],
      tests: { running: null, last: null }
    })
  })

  it('lists a task out of merge tries among what waits for the author, with the last failure', () => {
    const conflict: OrchestratorEvent = {
      type: 'task-merge-conflict',
      at,
      taskId: 'a',
      target: 'main'
    }
    const ready: OrchestratorEvent = { type: 'task-step-reached', at, taskId: 'a', step: 'ready' }
    const tries = Array.from({ length: MAX_MERGE_ATTEMPTS }, () => [ready, conflict]).flat()
    const state = apply(goal('g1'), plan('g1', 'a'), started('a'), ...tries)
    expect(orchestratorStatus(state, now, asPlanned).waitingForTheAuthor).toEqual([
      {
        task: 'a',
        stuck: t('orchestrator.mergeFailure.outOfTries', {
          count: MAX_MERGE_ATTEMPTS,
          lastFailure: t('orchestrator.mergeFailure.conflict', { target: 'main' })
        })
      }
    ])
  })

  it('shows a ticket goal by its key and shortens a long goal', () => {
    const state = apply(
      {
        type: 'goal-added',
        at,
        goal: { id: 'g1', text: 'Dark theme', source: { kind: 'ticket', ticket }, urgent: false }
      },
      {
        type: 'goal-added',
        at,
        goal: { id: 'g2', text: 'x'.repeat(400), source: { kind: 'words' }, urgent: false }
      }
    )
    const [first, second] = orchestratorStatus(state, now, asPlanned).goals
    expect(first).toMatchObject({ ticket: 'ENG-7', text: 'Dark theme' })
    expect(second.text).toBe(`${'x'.repeat(299)}…`)
  })

  it("says where each goal's plan is, and lists a plan that waits for the author's Approve", () => {
    const proposedTask = (id: string, dependsOn: string[] = []): PlannedTask => ({
      id,
      title: `Task ${id}`,
      dependsOn,
      ...TASK_PLAN,
      complexity: 8,
      builder: OPUS_RUN
    })
    const state = apply(
      goal('g1'),
      goal('g2'),
      goal('g3'),
      { type: 'settings-changed', at, settings: { autopilot: 'ask-me' } },
      { type: 'planner-started', at, goalId: 'g2', sessionId: 'planner' },
      {
        type: 'plan-proposed',
        at,
        goalId: 'g2',
        tasks: [proposedTask('a'), proposedTask('b', ['a'])]
      },
      { type: 'plan-task-dropped', at, goalId: 'g2', taskId: 'b', dropped: true },
      { type: 'planner-started', at, goalId: 'g3', sessionId: 'other' },
      { type: 'plan-failed', at, goalId: 'g3', reason: 'no-plan' }
    )
    const [planning, proposed, failed] = orchestratorStatus(state, now, asPlanned).goals
    expect(planning).toMatchObject({ plan: 'being planned', tasks: [] })
    expect(planning).not.toHaveProperty('proposed')
    expect(proposed).toMatchObject({
      plan: "the plan waits for the author's Approve",
      proposed: [
        { id: 'a', title: 'Task a', outcome: TASK_PLAN.outcome, complexity: 8, builder: 'Opus' },
        { id: 'b', after: ['a'], dropped: true }
      ]
    })
    expect(failed.plan).toBe(t('orchestrator.agent.plan.failed'))
  })

  it('names the builder that builds when the space has none of the one the plan gave', () => {
    const state = apply(goal('g1'), plan('g1', 'a'))
    const [{ tasks }] = orchestratorStatus(state, now, () => OPUS_RUN).goals
    expect(tasks).toMatchObject([{ id: 'a', complexity: 3, builder: 'Opus' }])
    expect(explainTask(state, 'a', null, now, () => SONNET_RUN).builder).toBe('Sonnet')
  })
})

describe('the tests in orchestratorStatus', () => {
  const unitTests: LiveStage = {
    name: 'test',
    kind: 'tests',
    status: 'done',
    elapsedMs: 120_400,
    counts: { passed: 4210, failed: 2, total: null },
    mode: 'counts',
    percent: 100,
    leftMs: 0,
    total: 8375,
    totalApprox: true
  }
  const command: LiveStage = {
    ...unitTests,
    name: 'command',
    status: 'running',
    elapsedMs: 30_000,
    counts: null,
    mode: 'time',
    percent: 40,
    leftMs: 200,
    total: null,
    totalApprox: false
  }
  const e2e: LiveStage = { ...command, name: 'e2e', status: 'waiting', elapsedMs: 0 }
  const live: LiveTestRun = {
    mode: 'time',
    percent: 41,
    leftMs: 419_600,
    stages: [unitTests, command, e2e],
    failedTests: ['chat > sends']
  }
  const started: OrchestratorEvent = { type: 'full-run-started', at, commit: 'c2' }
  const ran: RanStage[] = [
    { name: 'test', counts: { passed: 8373, failed: 2 } },
    { name: 'build', counts: null }
  ]
  const tests = (state: OrchestratorState, run?: LiveTestRun): TestsStatus =>
    orchestratorStatus(state, now, asPlanned, run).tests
  const coveringTwo = (): OrchestratorState => {
    const state = apply()
    state.fullRun.mergedSinceGreen = ['a', 'b']
    state.fullRun.mergedSinceRun = ['a', 'b']
    return reduceOrchestrator(state, started)
  }

  it("tells the running run's stages, counts, percentage, time left and the failures so far", () => {
    const state = coveringTwo()
    state.settings.fullRunCommand = 'make check'
    expect(tests(state, live)).toEqual({
      running: {
        commit: 'c2',
        covers: 2,
        percent: 41,
        measured: t('orchestrator.agent.tests.measured.time'),
        secondsLeft: 420,
        stages: [
          {
            stage: t('orchestrator.testStage.test'),
            status: 'done',
            seconds: 121,
            passed: 4210,
            failed: 2,
            total: 8375,
            totalApprox: true
          },
          { stage: 'make check', status: 'running', seconds: 30 },
          { stage: t('orchestrator.testStage.e2e'), status: 'waiting', seconds: 0 }
        ],
        failedSoFar: 2,
        failedTests: ['chat > sends']
      },
      last: null
    })
  })

  it('says a run whose stages have not begun is starting, not a first run', () => {
    expect(tests(apply(started)).running).toMatchObject({
      percent: null,
      measured: t('orchestrator.agent.tests.measured.starting'),
      secondsLeft: null,
      stages: [],
      failedSoFar: 0
    })
    expect(tests(apply(), live).running).toBeNull()
  })

  it('tells a pass with when it ran, what each stage counted, the tasks it covered and the flaky tests', () => {
    const state = reduceOrchestrator(coveringTwo(), {
      type: 'full-run-passed',
      at,
      flaky: ['chat > scrolls'],
      stages: ran
    })
    state.fullRun.mergedSinceRun = ['c']
    expect(tests(state).last).toEqual({
      result: t('orchestrator.agent.tests.result.green'),
      at: '10:00',
      commit: 'c2',
      mergedSince: 1,
      stages: [
        { stage: t('orchestrator.testStage.test'), passed: 8373, failed: 2 },
        { stage: t('orchestrator.testStage.build') }
      ],
      covered: 2,
      flaky: ['chat > scrolls']
    })
  })

  it("names a finished run's command stage plainly, as the command may have changed since", () => {
    const state = apply(started, {
      type: 'full-run-passed',
      at,
      stages: [{ name: 'command', counts: null }]
    })
    state.settings.fullRunCommand = 'make check'
    expect(tests(state).last?.stages).toEqual([{ stage: t('orchestrator.testStage.command') }])
  })

  it('names the commit whose run the author stopped, beside the last result', () => {
    const state = apply(started, { type: 'full-run-passed', at }, started, {
      type: 'full-run-stopped',
      at,
      commit: 'c3'
    })
    expect(tests(state)).toMatchObject({ running: null, stopped: 'c3', last: { commit: 'c2' } })
  })

  it('lists the first failed tests of a red run and counts the rest, inside the status cap', () => {
    const failed = Array.from({ length: 500 }, (_, i) => `${i} ${'long words '.repeat(100)}`)
    const state = apply(
      ...Array.from({ length: 40 }, (_, i) => goal(String(i))),
      started,
      { type: 'full-run-failed', at, failed, stages: ran },
      started
    )
    state.goals.forEach((goal) => {
      goal.text = 'x'.repeat(300)
    })
    const status = orchestratorStatus(state, now, asPlanned, { ...live, failedTests: failed })
    expect(JSON.stringify(status).length).toBeLessThanOrEqual(STATUS_MAX_CHARS)
    expect(status.goals.length).toBeGreaterThan(0)
    expect(status.tests.running?.failedSoFar).toBe(500)
    expect(status.tests.running?.failedTests).toHaveLength(TESTS_LISTED)
    expect(status.tests.last).toMatchObject({
      result: t('orchestrator.agent.tests.result.red'),
      stages: [{ passed: 8373, failed: 2 }, {}],
      failedTestsOmitted: 500 - TESTS_LISTED
    })
    expect(status.tests.last?.failedTests).toHaveLength(TESTS_LISTED)
    for (const name of status.tests.last?.failedTests ?? [])
      expect(name.length).toBeLessThanOrEqual(200)
  })

  it('counts failures a tool counted without naming them', () => {
    const unnamed = { ...live, stages: [unitTests], failedTests: [] }
    expect(tests(apply(started), unnamed).running).toMatchObject({
      failedSoFar: 2,
      failedTests: []
    })
  })

  it('tells why a run could not run', () => {
    const state = apply(started, {
      type: 'full-run-failed',
      at,
      failed: ['npm ci failed'],
      notRun: true
    })
    expect(tests(state).last).toEqual({
      result: t('orchestrator.agent.tests.result.notRun'),
      at: '10:00',
      commit: 'c2',
      mergedSince: 0,
      reason: 'npm ci failed'
    })
  })
})

describe('goalDetail', () => {
  it('returns finished goals with full text and all tasks and refuses unknown goals', () => {
    const state = apply(goal('g'), plan('g', 'a', 'b'))
    state.goals[0].finishedAt = at
    state.goals[0].text = 'x'.repeat(400)
    expect(goalDetail(state, 'g', now, asPlanned)).toMatchObject({
      id: 'g',
      text: 'x'.repeat(400),
      tasks: [{ id: 'a' }, { id: 'b' }]
    })
    expect(() => goalDetail(state, 'missing', now, asPlanned)).toThrow(
      t('orchestrator.agent.refused.unknownGoal', { id: 'missing' })
    )
  })
})

describe('explainTask', () => {
  it("tells a task's goal, place in the plan, branch, checks, the author's decisions and its history", () => {
    const state = apply(
      goal('g1'),
      plan('g1', 'a', 'b'),
      started('a'),
      { type: 'task-step-reached', at, taskId: 'a', step: 'checking' },
      { type: 'task-step-reached', at, taskId: 'a', step: 'ready' },
      { type: 'task-step-reached', at, taskId: 'a', step: 'merged' },
      started('b'),
      {
        type: 'question-asked',
        at,
        question: { id: 'q', taskId: 'b', text: 'Which?', options: ['A', 'B'], suggested: 'A' }
      },
      { type: 'question-answered', at, questionId: 'q', answer: 'A', by: 'timeout' },
      {
        type: 'stop-raised',
        at,
        stop: {
          id: 's',
          taskId: 'b',
          about: 'plan',
          reason: 'deleting-data',
          text: 'Drops a table'
        }
      },
      { type: 'stop-resolved', at, stopId: 's', approved: false },
      { type: 'task-waits', at, taskId: 'b', until: twoPm },
      { type: 'task-resumed', at, taskId: 'b' },
      { type: 'task-put-aside', at, taskId: 'b' },
      { type: 'task-resumed', at, taskId: 'b' },
      { type: 'task-stuck', kind: 'other', at, taskId: 'b' },
      {
        type: 'task-stuck',
        kind: 'other',
        at,
        taskId: 'b',
        reason: 'Codex could not start: spawn failed'
      }
    )
    expect(explainTask(state, 'b', 'moly/task-b', now, asPlanned)).toEqual({
      id: 'b',
      title: 'Task b',
      step: 'building',
      state: 'stuck: Codex could not start: spawn failed',
      outcome: TASK_PLAN.outcome,
      approach: TASK_PLAN.approach,
      risks: [],
      complexity: 3,
      builder: 'Codex',
      goal: { id: 'g1', text: 'Goal g1' },
      plan: {
        place: 2,
        of: 2,
        after: [{ id: 'a', title: 'Task a', state: 'added to the project' }]
      },
      branch: 'moly/task-b',
      checks: { beforeThePlan: null, afterTheTask: null },
      questions: [{ text: 'Which?', options: ['A', 'B'], answer: 'A', answeredBy: 'timeout' }],
      stops: [{ reason: 'deleting-data', text: 'Drops a table', approved: false }],
      history: [
        { at: '10:00', what: 'Planned' },
        { at: '10:00', what: 'Started building' },
        { at: '10:00', what: 'Asked the author: Which?' },
        { at: '10:00', what: 'Took its suggested answer after the set time: A' },
        { at: '10:00', what: "Stopped for the author's OK: Drops a table" },
        { at: '10:00', what: 'The author kept things as they are' },
        { at: '10:00', what: 'Waits, continues at 14:00' },
        { at: '10:00', what: 'Carried on' },
        { at: '10:00', what: 'Put aside' },
        { at: '10:00', what: 'Carried on' },
        { at: '10:00', what: 'Stuck' },
        { at: '10:00', what: 'Stuck: Codex could not start: spawn failed' }
      ]
    })
  })

  it('tells a task that needed no code change as done, not where it landed', () => {
    const state = apply(goal('g1'), plan('g1', 'a'), started('a'), {
      type: 'task-step-reached',
      at,
      taskId: 'a',
      step: 'merged',
      noChange: true
    })
    const explained = explainTask(state, 'a', 'moly/task-a', now, asPlanned)
    expect(explained.state).toBe('done · no code change needed')
    expect(explained.history.at(-1)?.what).toBe('Done · no code change needed')
  })

  it('tells a stall action and a put-aside in the task history', () => {
    const state = apply(
      goal('g1'),
      plan('g1', 'a'),
      started('a'),
      { type: 'task-stall-moved', at, taskId: 'a', action: 'ask-why', minutes: 20 },
      { type: 'task-put-aside', at, taskId: 'a', reason: 'ask-why' }
    )
    const explained = explainTask(state, 'a', 'moly/task-a', now, asPlanned)
    expect(explained.state).toBe(
      'put aside because it stood still: its builder did not say what is left'
    )
    expect(explained.history.slice(-2).map(({ what }) => what)).toEqual([
      'Stood still for 20 minutes: asked the builder what is left and why it stopped',
      'Put aside: its builder did not say what is left'
    ])
  })

  it('lists each automatic try once, never naming a limit', () => {
    const state = apply(
      goal('g1'),
      plan('g1', 'a'),
      started('a'),
      { type: 'task-stuck', at, taskId: 'a', kind: 'tests-failed' },
      { type: 'task-auto-retried', at, taskId: 'a', cause: 'main-moved', fromMain: 'clean' },
      { type: 'task-stuck', at, taskId: 'a', kind: 'limit' },
      { type: 'task-auto-retried', at, taskId: 'a', cause: 'waited' }
    )
    expect(
      explainTask(state, 'a', null, now, asPlanned).history.filter(({ what }) =>
        what.startsWith('Tried again')
      )
    ).toEqual([
      { at: expect.any(String), what: 'Tried again by itself after main moved on' },
      { at: expect.any(String), what: 'Tried again by itself after a wait' }
    ])
  })

  it('tells what checking the task against its worktree, branch and builder found', () => {
    const state = apply(
      goal('g1'),
      plan('g1', 'a'),
      started('a'),
      { type: 'task-found-builder-stopped', at, taskId: 'a' },
      { type: 'task-step-reached', at, taskId: 'a', step: 'checking' },
      { type: 'task-found-tests-stopped', at, taskId: 'a' },
      { type: 'task-found-lost', at, taskId: 'a', missing: 'branch' },
      { type: 'task-found-merged', at, taskId: 'a' }
    )
    expect(explainTask(state, 'a', null, now, asPlanned).history.map(({ what }) => what)).toEqual([
      'Planned',
      'Started building',
      'Found its builder stopped and told it to carry on',
      'Checking',
      'Found its tests stopped and ran them again',
      'Found its branch gone, so it is stuck',
      'Found already in the project'
    ])
  })

  it('tells what happened to its pull request', () => {
    const pull = {
      number: 7,
      url: 'u',
      target: 'main',
      head: 'h',
      pushedAt: at,
      remarks: 0,
      by: 'author' as const
    }
    const state = apply(
      goal('g1'),
      plan('g1', 'a'),
      started('a'),
      { type: 'task-step-reached', at, taskId: 'a', step: 'ready' },
      { type: 'task-pull-opened', at, taskId: 'a', pull },
      { type: 'task-pull-failed', at, taskId: 'a', fixes: ['checks'], remarks: 0 },
      { type: 'task-pull-pushed', at, taskId: 'a', head: 'h2' },
      { type: 'task-pull-stopped', at, taskId: 'a', number: 7, reason: 'closed' }
    )
    expect(
      explainTask(state, 'a', null, now, asPlanned)
        .history.map(({ what }) => what)
        .slice(-4)
    ).toEqual([
      'Opened pull request #7',
      'Its pull request needed fixes, so its builder fixes them',
      'Pushed its fixes to its pull request',
      t('orchestrator.line.pullStopped.closed', { title: state.tasks[0].title, number: 7 })
    ])
  })

  it('refuses a task it does not have', () => {
    expect(() => explainTask(apply(), 'nope', null, now, asPlanned)).toThrow(
      t('orchestrator.agent.refused.unknownTask', { id: 'nope' })
    )
  })
})

describe('the author commands', () => {
  const states: [string, Partial<OrchestratorTask>][] = [
    ['queued', {}],
    ['building', { step: 'building', status: 'running' }],
    ['checking', { step: 'checking', status: 'running' }],
    ['ready', { step: 'ready', status: 'idle' }],
    ['merged', { step: 'merged', status: 'idle' }],
    ['stuck', { step: 'building', status: 'stuck' }],
    ['needs-you', { step: 'building', status: 'needs-you' }],
    ['waits', { step: 'building', status: 'waits-until', waitsUntil: twoPm }],
    ['put-aside', { step: 'building', status: 'put-aside' }]
  ]
  const allowed = (
    refusal: (one: OrchestratorTask, at: Date, state: OrchestratorState) => string | null
  ): string[] =>
    states.filter(([, patch]) => refusal(task(patch), now, board) === null).map(([name]) => name)

  it('resume only a task put aside', () => {
    expect(allowed(resumeRefusal)).toEqual(['put-aside'])
    expect(resumeRefusal(task({}), now, board)).toBe(
      t('orchestrator.agent.refused.resume', { title: 'Add hello', state: 'queued' })
    )
  })

  it('put aside any task not in main at any step, and not one put aside already', () => {
    expect(allowed(putAsideRefusal)).toEqual([
      'queued',
      'building',
      'checking',
      'ready',
      'stuck',
      'needs-you',
      'waits'
    ])
    expect(putAsideRefusal(task({ step: 'merged', status: 'idle' }), now, board)).toBe(
      t('orchestrator.agent.refused.putAside', {
        title: 'Add hello',
        state: 'added to the project'
      })
    )
  })

  it('find a task by id or say how to find one', () => {
    const state = apply(goal('g1'), plan('g1', 'a'))
    expect(findTask(state, 'a').title).toBe('Task a')
    expect(() => findTask(state, 'b')).toThrow(
      t('orchestrator.agent.refused.unknownTask', { id: 'b' })
    )
  })
})

describe('reprioritiseEvents', () => {
  const state = apply(goal('g1'), goal('g2'), goal('g3'), plan('g3', 'c'))
  const queue = (from: OrchestratorState, events: OrchestratorEvent[]): string[] =>
    orchestratorStatus(events.reduce(reduceOrchestrator, from), now, asPlanned).goals.map(
      ({ id, urgent }) => (urgent ? `${id}!` : id)
    )

  it('marks a goal urgent and moves it, found by its own id or one of its tasks', () => {
    expect(queue(state, reprioritiseEvents(state, { goal: 'g3', place: 1 }, at))).toEqual([
      'g3',
      'g1',
      'g2'
    ])
    expect(queue(state, reprioritiseEvents(state, { goal: 'c', urgent: true }, at))).toEqual([
      'g3!',
      'g1',
      'g2'
    ])
    expect(
      queue(state, reprioritiseEvents(state, { goal: 'g2', urgent: true, place: 1 }, at))
    ).toEqual(['g2!', 'g1', 'g3'])
  })

  it('counts a place in the queue order orchestrator_status shows, urgent goals first', () => {
    const urgentFirst = apply(goal('a', true), goal('b'), goal('c'))
    expect(
      queue(urgentFirst, reprioritiseEvents(urgentFirst, { goal: 'c', place: 2 }, at))
    ).toEqual(['a!', 'c', 'b'])
    expect(
      queue(urgentFirst, reprioritiseEvents(urgentFirst, { goal: 'c', urgent: true, place: 1 }, at))
    ).toEqual(['c!', 'a!', 'b'])
    expect(
      queue(urgentFirst, reprioritiseEvents(urgentFirst, { goal: 'a', place: 1 }, at))
    ).toEqual(['a!', 'b', 'c'])
    expect(() => reprioritiseEvents(urgentFirst, { goal: 'c', place: 1 }, at)).toThrow(
      t('orchestrator.agent.refused.place', { from: 2, to: 3 })
    )
    expect(
      queue(
        urgentFirst,
        reprioritiseEvents(urgentFirst, { goal: 'a', urgent: false, place: 3 }, at)
      )
    ).toEqual(['b', 'c', 'a'])
  })

  it('refuses an unknown goal, a place outside the order, and a call that changes nothing', () => {
    expect(() => reprioritiseEvents(state, { goal: 'x', urgent: true }, at)).toThrow(
      t('orchestrator.agent.refused.unknownGoal', { id: 'x' })
    )
    expect(() => reprioritiseEvents(state, { goal: 'g1', place: 4 }, at)).toThrow(
      t('orchestrator.agent.refused.place', { from: 1, to: 3 })
    )
    expect(() => reprioritiseEvents(state, { goal: 'g1' }, at)).toThrow(
      t('orchestrator.agent.refused.nothingToChange')
    )
  })
})

describe('goalMoveEvents', () => {
  const held = (goalId: string): OrchestratorEvent => ({ type: 'goal-held', at, goalId })
  const queue = (from: OrchestratorState, events: OrchestratorEvent[]): string[] =>
    orchestratorStatus(events.reduce(reduceOrchestrator, from), now, asPlanned)
      .goals.filter(({ held }) => !held)
      .map(({ id, urgent }) => (urgent ? `${id}!` : id))

  it('takes the first place without urgency when no urgent goal goes before', () => {
    const state = apply(goal('a'), goal('b'), goal('c'))
    expect(queue(state, goalMoveEvents(state, 'c', 'next', at))).toEqual(['c', 'a', 'b'])
  })

  it('marks the goal urgent only when an urgent goal would still go first', () => {
    const state = apply(goal('a', true), goal('b'), goal('c'))
    expect(queue(state, goalMoveEvents(state, 'c', 'next', at))).toEqual(['c!', 'a!', 'b'])
    expect(queue(state, goalMoveEvents(state, 'b', 'next', at))).toEqual(['b!', 'a!', 'c'])
    const urgentLast = apply(goal('a'), goal('b', true))
    expect(queue(urgentLast, goalMoveEvents(urgentLast, 'b', 'next', at))).toEqual(['b!', 'a'])
  })

  it('takes the last place and clears urgency', () => {
    const state = apply(goal('a', true), goal('b'), goal('c'))
    expect(queue(state, goalMoveEvents(state, 'a', 'end', at))).toEqual(['b', 'c', 'a'])
    expect(queue(state, goalMoveEvents(state, 'b', 'end', at))).toEqual(['a!', 'c', 'b'])
  })

  it('leaves held goals out of the places', () => {
    const state = apply(goal('a'), goal('b', true), goal('c'), goal('d'), held('b'), held('c'))
    expect(queue(state, goalMoveEvents(state, 'd', 'next', at))).toEqual(['d', 'a'])
    expect(queue(state, goalMoveEvents(state, 'a', 'end', at))).toEqual(['d', 'a'])
    const events = goalMoveEvents(state, 'd', 'next', at)
    expect(events.some(({ type }) => type === 'goal-urgency-set')).toBe(false)
  })

  it('refuses an unknown goal and one with no place in the queue', () => {
    const state = apply(goal('a'), goal('b'), goal('ab'), held('b'))
    expect(() => goalMoveEvents(state, 'x', 'next', at)).toThrow(
      t('orchestrator.agent.refused.unknownGoal', { id: 'x' })
    )
    expect(() => goalMoveEvents(state, 'b', 'end', at)).toThrow(
      t('orchestrator.agent.refused.notInQueue', { id: 'b' })
    )
  })

  it('lists held goals after the queue, so the places it names are the status places', () => {
    const state = apply(goal('a'), goal('b'), goal('c'), goal('d', true), held('b'))
    const { goals } = orchestratorStatus(state, now, asPlanned)
    expect(goals.map(({ id, held }) => (held ? `${id}~` : id))).toEqual(['d', 'a', 'c', 'b~'])
    expect(
      reprioritiseEvents(state, { goal: 'c', place: 2 }, at).map((event) => event.type)
    ).toEqual(['goal-moved'])
    expect(queue(state, reprioritiseEvents(state, { goal: 'c', place: 2 }, at))).toEqual([
      'd!',
      'c',
      'a'
    ])
  })
})
