import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import {
  failedTests,
  failureReport,
  rerunnableFailures,
  rerunPassed,
  singleTestCommand,
  rerunnableE2eFailures,
  singleE2eCommand,
  e2eRerunPassed,
  fixesFailedE2e,
  fixGoalText,
  fullRunDue,
  mergedSinceGreen,
  openFixGoal,
  sendRefusal,
  testsToSteady,
  waitsToSend
} from '../../src/shared/orchestrator/full-run'
import { t } from '../../src/renderer/src/strings/t'
import { byId } from '../../src/shared/by-id'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import type { RanStage } from '../../src/shared/orchestrator/test-progress'
import {
  newOrchestrator,
  type GoalSource,
  type OrchestratorEvent,
  type OrchestratorState,
  type PlannedTask,
  type RunAllTests
} from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-16T09:00:00.000Z'
// The temporary worktree the recorded playwright runs ran in.
const FULL_RUN_DIR = '/tmp/sample/moly-full-run-Xa9Q2b'
// The report indents detail lines by four spaces and cuts them at 200 characters.
const DETAIL_LINE_LENGTH = '    '.length + 200
const apply = (state: OrchestratorState, ...events: OrchestratorEvent[]): OrchestratorState =>
  events.reduce(reduceOrchestrator, state)
const planned = (id: string): PlannedTask => ({ id, title: id, dependsOn: [], ...TASK_PLAN })

function board(
  ids: (string | PlannedTask)[],
  runAllTests: RunAllTests = 'stops-and-every-10'
): OrchestratorState {
  return apply(
    newOrchestrator('p', []),
    { type: 'settings-changed', at, settings: { runAllTests } },
    {
      type: 'goal-added',
      at,
      goal: { id: 'g', text: 'g', source: { kind: 'words' }, urgent: false }
    },
    {
      type: 'tasks-planned',
      at,
      goalId: 'g',
      tasks: ids.map((task) => (typeof task === 'string' ? planned(task) : task))
    }
  )
}

function merge(state: OrchestratorState, ...ids: string[]): OrchestratorState {
  return apply(
    state,
    ...ids.flatMap((taskId): OrchestratorEvent[] => [
      { type: 'task-started', at, taskId, molyTaskId: taskId },
      { type: 'task-step-reached', at, taskId, step: 'merged' }
    ])
  )
}

const idle = { mainCommit: 'c1', beforeSend: false }

describe('the full run record', () => {
  it('lists merged tasks until a green run covers them', () => {
    let state = merge(board(['a', 'b', 'c']), 'a', 'b')
    state = apply(state, { type: 'full-run-started', at, commit: 'c1' })
    state = merge(state, 'c')
    const stages: RanStage[] = [{ name: 'test', counts: { passed: 3, failed: 0 } }]
    state = apply(state, { type: 'full-run-passed', at, stages })
    expect(mergedSinceGreen(state).map(({ id }) => id)).toEqual(['c'])
    expect(state.fullRun.last).toEqual({
      result: 'green',
      commit: 'c1',
      at,
      failed: [],
      covered: 2,
      stages
    })
    expect(state.fullRun.running).toBeNull()
  })

  it('remembers the tests a green run passed only on the second try', () => {
    const run = (flaky: string[]): OrchestratorState =>
      apply(
        board([]),
        { type: 'full-run-started', at, commit: 'c1' },
        { type: 'full-run-passed', at, flaky }
      )
    expect(run(['x > y']).fullRun.last).toMatchObject({ result: 'green', flaky: ['x > y'] })
    expect(run([]).fullRun.last).not.toHaveProperty('flaky')
  })

  it('keeps tasks after a red run and remembers what failed', () => {
    let state = merge(board(['a']), 'a')
    state = apply(
      state,
      { type: 'full-run-started', at, commit: 'c1' },
      { type: 'full-run-failed', at, failed: ['x > y'] }
    )
    expect(state.fullRun.last).toMatchObject({ result: 'red', failed: ['x > y'] })
    expect(mergedSinceGreen(state).map(({ id }) => id)).toEqual(['a'])
    expect(state.fullRun.mergedSinceRun).toEqual([])
  })

  it('records a run with nothing to run as no pass, clears what it covered, and does not repeat on its commit', () => {
    let state = merge(board(['a', 'b']), 'a')
    state = apply(state, { type: 'full-run-started', at, commit: 'c1' })
    state = merge(state, 'b')
    state = apply(state, { type: 'full-run-nothing-to-run', at })
    expect(state.fullRun).toEqual({
      running: null,
      last: { result: 'nothing-to-run', commit: 'c1', at, failed: [] },
      mergedSinceGreen: ['b'],
      mergedSinceRun: ['b']
    })
    expect(fullRunDue(state, idle)).toBeNull()
    expect(fullRunDue(state, { mainCommit: 'c2', beforeSend: false })).toBe('work-stopped')
  })

  it('refuses a second start and ends a run without a result', () => {
    const state = merge(board(['a']), 'a')
    const started = apply(state, { type: 'full-run-started', at, commit: 'c1' })
    expect(() => apply(started, { type: 'full-run-started', at, commit: 'c1' })).toThrow()
    expect(apply(started, { type: 'full-run-stopped', at }).fullRun.running).toBeNull()
  })

  it('forgets a stop once another task merges', () => {
    const stopped = apply(
      board(['a', 'b']),
      { type: 'full-run-started', at, commit: 'c1' },
      { type: 'full-run-stopped', at, commit: 'c1' }
    )
    expect(stopped.fullRun.stopped).toBe('c1')
    expect(merge(stopped, 'a').fullRun.stopped).toBeUndefined()
  })

  it('waits on a stopped commit until main moves, and a new start clears the stop', () => {
    const started = apply(merge(board(['a']), 'a'), { type: 'full-run-started', at, commit: 'c1' })
    const stopped = apply(started, { type: 'full-run-stopped', at, commit: 'c1' })
    expect(apply(started, { type: 'full-run-stopped', at }).fullRun.stopped).toBeUndefined()
    expect(stopped.fullRun.stopped).toBe('c1')
    expect(fullRunDue(stopped, { mainCommit: 'c1', beforeSend: false })).toBeNull()
    expect(fullRunDue(stopped, { mainCommit: 'c2', beforeSend: false })).toBe('work-stopped')
    expect(
      apply(stopped, { type: 'full-run-started', at, commit: 'c1' }).fullRun.stopped
    ).toBeUndefined()
  })
})

describe('test step history', () => {
  it("keeps each step's last measure, the newest replacing the one before", () => {
    const state = apply(
      newOrchestrator('p', []),
      { type: 'test-step-measured', at, key: 'test:test', total: 8375, durationMs: 240_000 },
      { type: 'test-step-measured', at, key: 'build:build', total: null, durationMs: 90_000 },
      { type: 'test-step-measured', at, key: 'test:test', total: 8402, durationMs: 250_000 }
    )
    expect(state.testHistory).toEqual([
      { key: 'build:build', total: null, durationMs: 90_000 },
      { key: 'test:test', total: 8402, durationMs: 250_000 }
    ])
  })

  it('forgets the step measured longest ago once it holds 20', () => {
    const measured = Array.from({ length: 21 }, (_, i): OrchestratorEvent => ({
      type: 'test-step-measured',
      at,
      key: `command:check ${i}`,
      total: null,
      durationMs: 1000
    }))
    const keys = apply(newOrchestrator('p', []), ...measured).testHistory.map(({ key }) => key)
    expect(keys).toHaveLength(20)
    expect(keys).not.toContain('command:check 0')
    expect(keys.at(-1)).toBe('command:check 20')
  })
})

describe('merges the record counts', () => {
  it('forgets a merge that was undone and counts one found in main', () => {
    const merged = merge(board(['a', 'b']), 'a')
    const found = apply(
      merged,
      { type: 'task-started', at, taskId: 'b', molyTaskId: 'b' },
      { type: 'task-found-merged', at, taskId: 'b' }
    )
    expect(found.fullRun.mergedSinceGreen).toEqual(['a', 'b'])
    const undone = apply(
      board(['a']),
      { type: 'task-started', at, taskId: 'a', molyTaskId: 'a' },
      {
        type: 'task-step-reached',
        at,
        taskId: 'a',
        step: 'merged',
        merge: { branch: 'x', target: 'main', before: '1', commit: '2', tip: '3', by: 'author' }
      },
      { type: 'merge-undone', at, taskId: 'a', how: 'restore', branch: 'x', target: 'main' }
    )
    expect(undone.fullRun).toMatchObject({ mergedSinceGreen: [], mergedSinceRun: [] })
  })
})

describe('when a full run is due', () => {
  it('runs when the work stops and main moved', () => {
    expect(fullRunDue(merge(board(['a']), 'a'), idle)).toBe('work-stopped')
  })

  it('waits after a merge while the next task is queued with its dependencies in main', () => {
    const queued = board(['a', { ...planned('b'), dependsOn: ['a'] }], 'stops')
    const merged = merge(queued, 'a')
    expect(byId(merged.tasks, 'b', 'task')).toMatchObject({ step: 'planning', status: 'queued' })
    expect(fullRunDue(merged, idle)).toBeNull()
    expect(fullRunDue(merge(merged, 'b'), idle)).toBe('work-stopped')
  })

  it.each(['task-stuck', 'task-put-aside'] as const)(
    'runs when a queued task depends on a task that is %s',
    (type) => {
      const queued = board(['a', 'b', { ...planned('c'), dependsOn: ['a', 'b'] }], 'stops')
      const stopped = apply(
        merge(queued, 'a'),
        { type: 'task-started', at, taskId: 'b', molyTaskId: 'b' },
        type === 'task-stuck' ? { type, kind: 'other', at, taskId: 'b' } : { type, at, taskId: 'b' }
      )
      expect(fullRunDue(stopped, idle)).toBe('work-stopped')
    }
  )

  it('waits while a task is building', () => {
    const state = apply(merge(board(['a', 'b']), 'a'), {
      type: 'task-started',
      at,
      taskId: 'b',
      molyTaskId: 'b'
    })
    expect(fullRunDue(state, idle)).toBeNull()
  })

  it('waits for a ready task that merges on its own, not for one that waits for Accept', () => {
    const ready = (merging: boolean): OrchestratorState =>
      apply(
        merge(board(['a', 'b']), 'a'),
        { type: 'settings-changed', at, settings: { mergeOnItsOwn: merging } },
        { type: 'task-started', at, taskId: 'b', molyTaskId: 'b' },
        { type: 'task-step-reached', at, taskId: 'b', step: 'ready' }
      )
    expect(fullRunDue(ready(true), idle)).toBeNull()
    expect(fullRunDue(ready(false), idle)).toBe('work-stopped')
    const timed = ready(true)
    timed.questions = [
      {
        id: 'q',
        taskId: 'b',
        text: 'Which?',
        options: ['Yes'],
        suggested: 'Yes',
        askedAt: at,
        answer: { text: 'Yes', by: 'timeout', at }
      }
    ]
    expect(fullRunDue(timed, idle)).toBeNull()
    timed.tasks[1].untested = true
    expect(fullRunDue(timed, idle)).toBe('work-stopped')
  })

  it('does not run on a commit that already ran, or with nothing merged', () => {
    const ran = apply(
      merge(board(['a']), 'a'),
      { type: 'full-run-started', at, commit: 'c1' },
      { type: 'full-run-passed', at }
    )
    expect(fullRunDue(ran, idle)).toBeNull()
    expect(fullRunDue(board(['a']), idle)).toBeNull()
    expect(fullRunDue(ran, { mainCommit: 'c2', beforeSend: false })).toBe('work-stopped')
  })

  it('runs after every 10 merges even while work goes on', () => {
    const ids = Array.from({ length: 11 }, (_, index) => `t${index}`)
    const busy = (state: OrchestratorState): OrchestratorState =>
      apply(state, { type: 'task-started', at, taskId: 't10', molyTaskId: 't10' })
    expect(fullRunDue(busy(merge(board(ids), ...ids.slice(0, 9))), idle)).toBeNull()
    expect(fullRunDue(busy(merge(board(ids), ...ids.slice(0, 10))), idle)).toBe('every-n-tasks')
  })

  it('runs before a send to GitHub even while work goes on', () => {
    const state = apply(merge(board(['a', 'b']), 'a'), {
      type: 'task-started',
      at,
      taskId: 'b',
      molyTaskId: 'b'
    })
    expect(fullRunDue(state, { ...idle, beforeSend: true })).toBe('before-send')
  })

  it('follows the setting and never doubles a running run', () => {
    expect(fullRunDue(merge(board(['a'], 'off'), 'a'), { ...idle, beforeSend: true })).toBeNull()
    const ten = Array.from({ length: 10 }, (_, index) => `t${index}`)
    const stopsOnly = merge(board([...ten, 'x'], 'stops'), ...ten)
    expect(
      fullRunDue(apply(stopsOnly, { type: 'task-started', at, taskId: 'x', molyTaskId: 'x' }), idle)
    ).toBeNull()
    const going = apply(merge(board(['a']), 'a'), { type: 'full-run-started', at, commit: 'c0' })
    expect(fullRunDue(going, idle)).toBeNull()
  })
})

describe('failed test names', () => {
  it('reads vitest', () => {
    const tail = [
      ' FAIL  tests/a.test.ts > suite > does a thing',
      ' × suite > other thing 12ms',
      ' Test Files  1 failed'
    ].join('\n')
    expect(failedTests(tail)).toEqual(['tests/a.test.ts > suite > does a thing'])
  })

  it('reads playwright', () => {
    const tail = '  1) [chromium] › e2e/a.spec.ts:12:5 › opens the board ─────────\n  2 failed'
    expect(failedTests(tail)).toEqual(['[chromium] › e2e/a.spec.ts:12:5 › opens the board'])
  })

  it('reads past the cursor codes the playwright line reporter writes before a failure', () => {
    const tail = '\u001b[1A\u001b[2K  1) [chromium] › e2e/a.spec.ts:12:5 › opens the board ───\n'
    expect(failedTests(tail)).toEqual(['[chromium] › e2e/a.spec.ts:12:5 › opens the board'])
  })

  it('falls back to the end of the output', () => {
    const tail = Array.from({ length: 15 }, (_, index) => `line ${index}`).join('\n')
    const names = failedTests(`${tail}\n\n`)
    expect(names).toHaveLength(10)
    expect(names.at(-1)).toBe('line 14')
  })
})

describe('a red run and GitHub', () => {
  const fixGoal: OrchestratorEvent = {
    type: 'goal-added',
    at,
    goal: { id: 'fix', text: 'Fix', source: { kind: 'full-run' }, urgent: true }
  }
  const ready = (state: OrchestratorState, taskId: string): OrchestratorState =>
    apply(
      state,
      { type: 'task-started', at, taskId, molyTaskId: taskId },
      { type: 'task-step-reached', at, taskId, step: 'ready' }
    )
  const red = (state: OrchestratorState): OrchestratorState =>
    apply(
      state,
      { type: 'full-run-started', at, commit: 'c1' },
      { type: 'full-run-failed', at, failed: ['x > y'] }
    )

  it('sends a task only once a green run tested the tip of main it goes onto', () => {
    const state = ready(board(['a']), 'a')
    const [task] = state.tasks
    const waits = t('orchestrator.fullRun.sendWaits')
    expect(sendRefusal(state, task, 'c1')).toBe(waits)
    expect(sendRefusal(red(state), task, 'c1')).toBe(waits)
    const green = apply(
      state,
      { type: 'full-run-started', at, commit: 'c1' },
      { type: 'full-run-passed', at }
    )
    expect(sendRefusal(green, task, 'c1')).toBeNull()
    expect(sendRefusal(green, task, 'c2')).toBe(waits)
    expect(sendRefusal(ready(board(['a'], 'off'), 'a'), task, 'c1')).toBeNull()
  })

  it('sends a task when a run found nothing to run on the tip of main it goes onto', () => {
    const state = apply(
      ready(board(['a']), 'a'),
      { type: 'full-run-started', at, commit: 'c1' },
      { type: 'full-run-nothing-to-run', at }
    )
    const [task] = state.tasks
    expect(sendRefusal(state, task, 'c1')).toBeNull()
    expect(sendRefusal(state, task, 'c2')).toBe(t('orchestrator.fullRun.sendWaits'))
  })

  it('lets the fix of a red run go to GitHub, as the run cannot pass before it is in main', () => {
    let state = red(ready(board(['a']), 'a'))
    state = apply(state, fixGoal, {
      type: 'tasks-planned',
      at,
      goalId: 'fix',
      tasks: [planned('f')]
    })
    state = ready(state, 'f')
    expect(openFixGoal(state)?.id).toBe('fix')
    expect(sendRefusal(state, byId(state.tasks, 'f', 'task'), 'c1')).toBeNull()
    expect(waitsToSend(state)).toBe(true)
    expect(waitsToSend(apply(state, { type: 'task-put-aside', at, taskId: 'a' }))).toBe(false)
    const finished = apply(state, {
      type: 'goal-finished',
      at,
      goalId: 'fix',
      summary: {
        tasks: 1,
        landing: 'main',
        minutes: 1,
        answeredByAuthor: 0,
        decidedByAgent: 0,
        remarksFixed: 0
      },
      lessons: []
    })
    expect(openFixGoal(finished)).toBeUndefined()
  })

  it('tells a goal fixing a red run that failed at its e2e step from other goals', () => {
    const red = (step: 'test' | 'e2e'): GoalSource => ({
      kind: 'full-run',
      failure: { step, script: step, tests: [] }
    })
    expect(fixesFailedE2e(red('e2e'))).toBe(true)
    expect(fixesFailedE2e(red('test'))).toBe(false)
    expect(fixesFailedE2e({ kind: 'full-run' })).toBe(false)
    expect(fixesFailedE2e({ kind: 'words' })).toBe(false)
  })

  it('steadies a flaky test only while no unfinished goal is making it steady', () => {
    const steady: OrchestratorEvent = {
      type: 'goal-added',
      at,
      goal: {
        id: 's',
        text: 'Make a steady',
        source: { kind: 'steady-test', test: 'a' },
        urgent: false
      }
    }
    const state = apply(board([]), steady)
    expect(testsToSteady(state, ['a', 'b', 'b'])).toEqual(['b'])
    const finished = apply(state, {
      type: 'goal-finished',
      at,
      goalId: 's',
      summary: {
        tasks: 1,
        landing: 'main',
        minutes: 1,
        answeredByAuthor: 0,
        decidedByAgent: 0,
        remarksFixed: 0
      },
      lessons: []
    })
    expect(testsToSteady(finished, ['a'])).toEqual(['a'])
  })

  it('names the failed tests and the tasks merged since the last green run', () => {
    const state = merge(board(['a', 'b']), 'a', 'b')
    expect(fixGoalText(state, ['x > y'], '')).toBe(
      t('orchestrator.fullRun.fixGoal', {
        failed: `- x > y ${t('orchestrator.fullRun.detailsNotKept')}`,
        tasks: '- a\n- b'
      })
    )
  })
})

describe('failure report', () => {
  it('gives each vitest test its assertion and the end of its output', () => {
    const output = [
      '\u001b[31m FAIL \u001b[39m  tests/a.test.ts > suite > one',
      'AssertionError: expected 1 to be 2',
      '- Expected',
      '+ Received',
      '⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯',
      ' FAIL  tests/a.test.ts > suite > two',
      'Error: boom',
      ' Test Files  1 failed'
    ].join('\n')
    expect(
      failureReport(output, ['tests/a.test.ts > suite > one', 'tests/a.test.ts > suite > two'])
    ).toBe(
      [
        '- tests/a.test.ts > suite > one',
        '    AssertionError: expected 1 to be 2',
        '    - Expected',
        '    + Received',
        '- tests/a.test.ts > suite > two',
        '    Error: boom'
      ].join('\n')
    )
  })

  it('reads a playwright block without its box characters', () => {
    const output = [
      '  1) [chromium] › e2e/a.spec.ts:12:5 › opens the board ─────',
      '    Error: expect(locator).toBeVisible()',
      '      │ Received: hidden',
      '  2 failed'
    ].join('\n')
    expect(failureReport(output, ['[chromium] › e2e/a.spec.ts:12:5 › opens the board'])).toBe(
      [
        '- [chromium] › e2e/a.spec.ts:12:5 › opens the board',
        '    Error: expect(locator).toBeVisible()',
        '    Received: hidden'
      ].join('\n')
    )
  })

  it('shares one block between consecutive headers', () => {
    const output = [
      ' FAIL  a.test.ts > one',
      ' FAIL  a.test.ts > two',
      'Error: same',
      ' Tests  2 failed'
    ].join('\n')
    expect(failureReport(output, ['a.test.ts > one', 'a.test.ts > two'])).toBe(
      '- a.test.ts > one\n    Error: same\n- a.test.ts > two\n    Error: same'
    )
  })

  it('lists names that are not tests as they are', () => {
    expect(failureReport(null, ['build broke'])).toBe('- build broke')
  })

  it('shows the line where a playwright test failed, with Expected and Received', async () => {
    const output = await readFile('tests/fixtures/full-run/playwright.txt', 'utf8')
    expect(failureReport(output, failedTests(output))).toBe(
      [
        '- [development] › e2e/board.spec.ts:3:1 › lists the columns in order',
        '    Error: expect(received).toEqual(expected) // deep equality',
        '    - Expected  - 1',
        '    + Received  + 1',
        '      Array [',
        '        "todo",',
        '    -   "done",',
        '        "doing",',
        '    +   "done",',
        '      ]',
        '    at e2e/board.spec.ts:5:19',
        "      3 | test('lists the columns in order', async () => {",
        "      4 |   const columns = ['todo', 'doing', 'done']",
        "    > 5 |   expect(columns).toEqual(['todo', 'done', 'doing'])",
        '      6 | })',
        '      7 |',
        '- [development] › e2e/orchestrator-linear.spec.ts:102:1 › a labelled Linear issue becomes a task, and its status follows the task until it is in main',
        '    Error: expect(received).toBe(expected) // Object.is equality',
        '    Expected: "hello.txt"',
        '    Received: ""',
        '    at e2e/orchestrator-linear.spec.ts:153:84',
        "      151 |     expect(fake.status()).toBe('Done')",
        "      152 |     expect(fake.moves).toEqual(['In Progress', 'In Review', 'Done'])",
        "    > 153 |     expect(await runGit(env, repo, 'ls-tree', '--name-only', 'HEAD', 'hello.txt')).toBe('hello.txt')",
        '      154 |     await openRecentlyDone(page)',
        "      155 |     await expect(row.getByText(t('orchestrator.mergedBy.author'), { exact: true })).toBeVisible()"
      ].join('\n')
    )
  })

  it('marks the line a vitest location points at, in the file that threw', async () => {
    const output = await readFile('tests/fixtures/full-run/vitest.txt', 'utf8')
    expect(failureReport(output, failedTests(output))).toBe(
      [
        '- tests/board.test.ts > board > counts the columns',
        '    AssertionError: expected 2 to be 3 // Object.is equality',
        '    - Expected',
        '    + Received',
        '    - 3',
        '    + 2',
        '    at tests/board.test.ts:12:19',
        "      10 |     const columns = ['todo', 'doing']",
        '      11 |     const extra = columns.length',
        '    > 12 |     expect(extra).toBe(3)',
        '      13 |     expect(columns).toHaveLength(2)',
        '      14 |   })',
        '- tests/board.test.ts > board > keeps the order',
        "    AssertionError: expected { first: 'a', second: 'b' } to deeply equal { first: 'a', second: 'c' }",
        '    - Expected',
        '    + Received',
        '      {',
        '        "first": "a",',
        '    -   "second": "c",',
        '    +   "second": "b",',
        '      }',
        '    at tests/board.test.ts:18:19',
        "      16 |   it('keeps the order', () => {",
        "      17 |     const order = { first: 'a', second: 'b' }",
        "    > 18 |     expect(order).toEqual({ first: 'a', second: 'c' })",
        '      19 |   })',
        '      20 |',
        '- tests/board.test.ts > board > reads a number',
        '    Error: empty input',
        '    at tests/board.test.ts:4:26',
        '      2 |',
        '      3 | function parse(text: string): number {',
        "    > 4 |   if (text === '') throw new Error('empty input')",
        '      5 |   return Number(text)',
        '      6 | }'
      ].join('\n')
    )
  })

  it('keeps a timeout with its cause and a locator failure with its locator, up to the call log', async () => {
    const output = await readFile('tests/fixtures/full-run/playwright-timeout.txt', 'utf8')
    expect(failureReport(output, failedTests(output))).toBe(
      [
        '- [development] › e2e/board.spec.ts:3:1 › opens a card',
        '    Test timeout of 2000ms exceeded.',
        '    Error: locator.click: Test timeout of 2000ms exceeded.',
        '    at e2e/board.spec.ts:5:57',
        "      3 | test('opens a card', async ({ page }) => {",
        "      4 |   await page.setContent('<main><h1>Board</h1></main>')",
        "    > 5 |   await page.getByRole('button', { name: 'Open card' }).click()",
        "      6 |   await expect(page.getByRole('dialog')).toBeVisible()",
        '      7 | })',
        '- [development] › e2e/board.spec.ts:9:1 › shows the board title',
        '    Error: expect(locator).toBeVisible() failed',
        "    Locator: getByRole('heading', { name: 'Board' })",
        '    Expected: visible',
        '    Timeout: 500ms',
        '    Error: element(s) not found',
        '    at e2e/board.spec.ts:11:62',
        "       9 | test('shows the board title', async ({ page }) => {",
        "      10 |   await page.setContent('<main><h1 hidden>Board</h1></main>')",
        "    > 11 |   await expect(page.getByRole('heading', { name: 'Board' })).toBeVisible()",
        '      12 | })',
        '      13 |'
      ].join('\n')
    )
  })

  it('keeps each change of a long diff with its nesting and marks the lines left out', async () => {
    const output = await readFile('tests/fixtures/full-run/vitest-diff-and-soft.txt', 'utf8')
    const [report] = failureReport(output, failedTests(output)).split('\n- ')
    expect(report).toBe(
      [
        '- tests/settings.test.ts > settings > keeps the defaults',
        '    AssertionError: expected { …(20) } to deeply equal { …(20) }',
        '    - Expected',
        '    + Received',
        '        "field15": {',
        '          "level": 14,',
        '    -     "on": true,',
        '    +     "on": false,',
        '        },',
        '        "field16": {',
        '    …',
        '        },',
        '        "field3": {',
        '    -     "level": 2,',
        '    +     "level": 9,',
        '          "on": true,',
        '        },',
        '    at tests/settings.test.ts:10:19',
        "       8 |   it('keeps the defaults', () => {",
        '       9 |     const saved = { ...defaults, field3: { on: true, level: 9 }, field…',
        '    > 10 |     expect(saved).toEqual(defaults)',
        '      11 |   })',
        '      12 |'
      ].join('\n')
    )
  })

  it('marks a diff cut at its length limit, and keeps the cut change whole', () => {
    const output = [
      ' FAIL  a.test.ts > one',
      'AssertionError: expected 1 to deeply equal 2',
      '- Expected',
      '+ Received',
      '- a1',
      '+ b1',
      ...Array.from({ length: 8 }, () => '  c'),
      ...['- a2', '- a3', '- a4', '- a5', '+ b2', '+ b3', '+ b4', '+ b5'],
      ' ❯ a.test.ts:3:5',
      '      3|   expect(1).toEqual(2)',
      ' Test Files  1 failed'
    ].join('\n')
    expect(failureReport(output, ['a.test.ts > one'])).toBe(
      [
        '- a.test.ts > one',
        '    AssertionError: expected 1 to deeply equal 2',
        '    - Expected',
        '    + Received',
        '    - a1',
        '    + b1',
        '      c',
        '      c',
        '    …',
        '      c',
        '      c',
        '    …',
        '    at a.test.ts:3:5',
        '    > 3 |   expect(1).toEqual(2)'
      ].join('\n')
    )
  })

  it.each(['vitest-diff-and-soft', 'playwright-soft'])(
    'shows the first of several soft failures in one test: %s',
    async (fixture) => {
      const output = await readFile(`tests/fixtures/full-run/${fixture}.txt`, 'utf8')
      const report = failureReport(output, failedTests(output))
      expect(report).toMatch(/> 1?4 \| {3,5}expect\.soft\(1 \+ 1\)\.toBe\(3\)/)
      expect(report).not.toMatch(/> 1?5 \|/)
    }
  )

  it('cuts long lines and keeps the end of a long location', async () => {
    const recorded = await readFile('tests/fixtures/full-run/playwright.txt', 'utf8')
    const output = recorded
      .replace("toBe('hello.txt')\n", `toBe('${'x'.repeat(300)}')\n`)
      .replaceAll(FULL_RUN_DIR, `/${'d'.repeat(300)}`)
    const report = failureReport(output, failedTests(output)).split('\n')
    expect(Math.max(...report.slice(1).map((line) => line.length))).toBe(DETAIL_LINE_LENGTH)
    expect(report).toContainEqual(
      expect.stringMatching(/^ {4}at d{150,}\/e2e\/orchestrator-linear\.spec\.ts:153:84$/)
    )
    expect(report.find((line) => line.startsWith('    > 153 |'))).toHaveLength(DETAIL_LINE_LENGTH)
  })

  it('keeps the assertion and the end of the output when no line is marked as failed', () => {
    const output = [
      ' FAIL  a.test.ts > one',
      'Error: boom',
      '12| some code',
      '13| more code',
      ' Test Files  1 failed'
    ].join('\n')
    expect(failureReport(output, ['a.test.ts > one'])).toBe(
      '- a.test.ts > one\n    Error: boom\n    12| some code\n    13| more code'
    )
  })

  it('names a test whose block was cut off, and caps the list', () => {
    const names = Array.from({ length: 12 }, (_, index) => `t${index}`)
    const lines = failureReport('', names).split('\n')
    expect(lines).toHaveLength(11)
    expect(lines[0]).toBe(`- t0 ${t('orchestrator.fullRun.detailsNotKept')}`)
    expect(lines[10]).toBe(t('orchestrator.fullRun.moreFailures', { count: 2 }))
  })
})

describe('re-running one test', () => {
  it('builds the command from a vitest name, escaping the title', () => {
    expect(singleTestCommand('tests/a.test.ts > suite > runs (fast) [1]')).toEqual([
      'npm',
      'run',
      'test',
      '--',
      'tests/a.test.ts',
      '-t',
      '^suite runs \\(fast\\) \\[1\\]$'
    ])
  })

  it('has no command for a name that is not a vitest test', () => {
    expect(singleTestCommand('[chromium] › e2e/a.spec.ts:12:5 › opens')).toBeNull()
    expect(singleTestCommand('tests/a.test.ts')).toBeNull()
  })

  it('re-runs only when every failure is a named vitest test', () => {
    expect(rerunnableFailures(' FAIL  tests/a.test.ts > s > t')).toEqual([
      'tests/a.test.ts > s > t'
    ])
    expect(rerunnableFailures('line 1\nline 2')).toEqual([])
    expect(rerunnableFailures(' FAIL  tests/a.test.ts > s > t\n FAIL  odd name')).toEqual([])
  })

  it('does not count a run that ran no test as a pass', () => {
    expect(rerunPassed({ passed: true, output: '      Tests  1 passed (1)' })).toBe(true)
    expect(rerunPassed({ passed: true, output: 'Tests  1 skipped (1)' })).toBe(false)
    expect(rerunPassed({ passed: false, output: 'Tests  1 passed | 1 failed' })).toBe(false)
  })
})

describe('re-running one e2e test', () => {
  const first = '[development] › e2e/a.spec.ts:12:5 › board › opens (fast)'
  const second = '[packaged] › e2e/b.spec.ts:30:2 › saves'

  it.each(['e2e', 'test:e2e'])('builds a %s command using the file and line', (script) => {
    expect(singleE2eCommand(script, first)).toEqual([
      'npm',
      'run',
      script,
      '--',
      'e2e/a\\.spec\\.ts:12'
    ])
  })

  it('reads failures from unnamed projects in either list', () => {
    const name = 'e2e/a.spec.ts:12:5 › opens'
    expect(rerunnableE2eFailures(`  1) ${name}`)).toEqual([name])
    expect(rerunnableE2eFailures(`  1 failed\n    ${name}`)).toEqual([name])
    expect(singleE2eCommand('e2e', name)).toEqual([
      'npm',
      'run',
      'e2e',
      '--',
      'e2e/a\\.spec\\.ts:12'
    ])
  })

  it('escapes the file filter so special characters match literally', () => {
    const file = 'e2e/[board]/opens (fast).spec.ts'
    const command = singleE2eCommand('e2e', `[development] › ${file}:12:5 › opens`)
    expect(command).toEqual([
      'npm',
      'run',
      'e2e',
      '--',
      'e2e/\\[board\\]/opens \\(fast\\)\\.spec\\.ts:12'
    ])
    const filter = command?.at(-1)?.replace(/:12$/, '') ?? ''
    expect(new RegExp(filter).test(file)).toBe(true)
    expect(new RegExp(filter).test('e2e/b/opens fastXspecXts')).toBe(false)
  })

  it.each([
    'tests/a.test.ts > suite > test',
    '[development] › e2e/a.spec.ts › opens',
    '[development] › e2e/a.spec.ts:0:5 › opens',
    '[development] › e2e/a.spec.ts:12:5 › '
  ])('rejects a name without a test location: %s', (name) => {
    expect(singleE2eCommand('e2e', name)).toBeNull()
  })

  it('reads numbered diagnostics and strips colour and separators', () => {
    expect(
      rerunnableE2eFailures(`\u001b[31m  1) ${first} ─────\u001b[39m\n  2) ${second}`)
    ).toEqual([first, second])
  })

  it('recovers all failures from the closing list when diagnostics were cut off', () => {
    expect(
      rerunnableE2eFailures(`error tail\n  2 failed\n    ${first}\n    ${second}\n  3 passed (2s)`)
    ).toEqual([first, second])
  })

  it('uses the closing failures rather than flaky retry diagnostics', () => {
    expect(
      rerunnableE2eFailures(
        `  1) ${first}\n  2) ${second}\n  1 failed\n    ${second}\n  1 flaky\n    ${first}`
      )
    ).toEqual([second])
    expect(rerunnableE2eFailures(`  1) ${first}\n  1 flaky\n    ${first}`)).toEqual([])
  })

  it('does not repeat names printed in both lists', () => {
    expect(rerunnableE2eFailures(`  1) ${first}\n  1 failed\n    ${first}`)).toEqual([first])
  })

  it.each([
    'build failed',
    `  2) ${second}`,
    `  2 failed\n    ${first}`,
    `  2 failed\n    ${first}\n    odd name`,
    `  1) ${first}\n  2) unknown failure`,
    `  1) ${first}\n FAIL tests/a.test.ts > other`,
    `  1 failed\n    ${first}\n  1 interrupted`,
    `  1 failed\n    ${first}\n  1 error was not a part of any test`
  ])('refuses incomplete or unrecognized failures: %s', (output) => {
    expect(rerunnableE2eFailures(output)).toEqual([])
  })

  it.each([
    ['  1 passed (2s)', true, true],
    ['\u001b[32m  12 passed\u001b[39m (2s)', true, true],
    ['  1 flaky\n    retry\n  1 passed (2s)', true, true],
    ['  0 passed', true, false],
    ['  1 skipped', true, false],
    ['No tests found', true, false],
    ['Tests 1 passed', true, false],
    ['  1 passed\n  1 failed', true, false],
    ['  1 passed\n  1 interrupted', true, false],
    ['  1 passed\n  1 error was not a part of any test', true, false],
    ['  1 passed', false, false]
  ])('checks the process result and a nonempty pass summary: %s', (output, passed, expected) => {
    expect(e2eRerunPassed({ passed, output })).toBe(expected)
  })
})
