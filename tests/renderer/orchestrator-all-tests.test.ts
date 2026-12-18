// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AllTestsRow } from '../../src/renderer/src/components/OrchestratorAllTests'
import { clockTime } from '../../src/renderer/src/format'
import { useMoly } from '../../src/renderer/src/store'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState,
  type PlannedTask
} from '../../src/shared/orchestrator/state'
import {
  NO_TEST_PROGRESS,
  type LiveStage,
  type LiveTestRun
} from '../../src/shared/orchestrator/test-progress'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { button, click, mockMoly, render } from '../fixtures/dom'

// The row says the time against the clock, so the clock stands at the run's time.
const at = '2026-11-16T12:00:00.000Z'
const time = clockTime(at)
const planned = (id: string): PlannedTask => ({
  id,
  title: `Task ${id}`,
  dependsOn: [],
  ...TASK_PLAN
})

// A board whose tasks a, b and c go into main after the runs before, and ahead of the runs after.
function board(before: OrchestratorEvent[], after: OrchestratorEvent[] = []): OrchestratorState {
  const ids = ['a', 'b', 'c']
  const events: OrchestratorEvent[] = [
    {
      type: 'goal-added',
      at,
      goal: { id: 'g', text: 'g', source: { kind: 'words' }, urgent: false }
    },
    { type: 'tasks-planned', at, goalId: 'g', tasks: ids.map(planned) },
    ...before,
    ...ids.flatMap((taskId): OrchestratorEvent[] => [
      { type: 'task-started', at, taskId, molyTaskId: taskId },
      { type: 'task-step-reached', at, taskId, step: 'merged' }
    ]),
    ...after
  ]
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

const red = (failed: string[]): OrchestratorState =>
  board([], [started, { type: 'full-run-failed', at, failed }])

const started: OrchestratorEvent = { type: 'full-run-started', at, commit: 'c1' }

function row(orchestrator: OrchestratorState): HTMLElement | null {
  const { container } = render(createElement(AllTestsRow, { orchestrator }))
  return container.querySelector('section[aria-label="All tests"]')
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(at)
  mockMoly({})
})
afterEach(() => {
  vi.useRealTimers()
  useMoly.setState({ testProgress: NO_TEST_PROGRESS })
})

const MIN = 60_000

function stage(name: LiveStage['name'], fields: Partial<LiveStage>): LiveStage {
  return {
    name,
    kind: name === 'build' ? 'build' : 'tests',
    status: 'waiting',
    elapsedMs: 0,
    counts: null,
    mode: 'counts',
    percent: 0,
    leftMs: 0,
    total: null,
    totalApprox: false,
    ...fields
  }
}

// The row of a running full run while Moly reads this progress of it.
interface ShownRow {
  section: HTMLElement
  head: string | null | undefined
  stages: (string | null)[]
  parts: string[]
}

function shownLiveRow(
  live: Omit<LiveTestRun, 'failedTests'> & { failedTests?: string[] },
  events: OrchestratorEvent[] = [started]
): ShownRow {
  useMoly.setState({
    testProgress: { fullRuns: { p: { failedTests: [], ...live } }, tasks: {} }
  })
  const section = row(board([], events))
  if (!section) throw new Error('Missing All tests row')
  const stages = [...section.querySelectorAll('li')].map(({ textContent }) => textContent)
  const parts = [...section.querySelectorAll('[role="progressbar"] span')].map(
    (part) => `${part.className} ${(part as HTMLElement).style.width}`
  )
  const head = section.querySelector('b')?.parentElement?.textContent
  return { section, head, stages, parts }
}

const unitTests = stage('test', {
  status: 'running',
  elapsedMs: 4 * MIN,
  counts: { passed: 4210, failed: 0, total: null },
  percent: 50,
  leftMs: 4 * MIN,
  total: 8375,
  totalApprox: true
})

it('shows a running run by its percentage, time left, bar and a line per stage', () => {
  const { head, stages, parts, section } = shownLiveRow({
    mode: 'counts',
    percent: 50,
    leftMs: 7 * MIN,
    stages: [unitTests, stage('build', { kind: 'build' }), stage('e2e', {})]
  })
  expect(head).toBe('All tests · 50% · ~7m left')
  expect(parts).toEqual(['bg-st-done 50%'])
  expect(stages).toEqual([
    'Unit tests4,210 of ~8,375 passed · 0 failed',
    'Buildnext',
    'E2Eafter the build'
  ])
  expect(section.className).not.toContain('st-error')
})

it('names failed tests as they fail, with the triangle, the word and a striped part of the bar', () => {
  const failed = Array.from({ length: 7 }, (_, index) => `e2e/x.spec.ts:${index} › fails`)
  const { head, stages, parts, section } = shownLiveRow({
    mode: 'counts',
    percent: 78,
    leftMs: 4 * MIN,
    failedTests: failed,
    stages: [
      stage('test', {
        status: 'done',
        elapsedMs: 4 * MIN + 12_000,
        counts: { passed: 8375, failed: 0, total: 8375 },
        percent: 100,
        total: 8375
      }),
      stage('build', { status: 'done', elapsedMs: 65_000, counts: null, mode: 'time' }),
      stage('e2e', {
        status: 'running',
        counts: { passed: 41, failed: 7, total: 96 },
        percent: 50,
        total: 96
      })
    ]
  })
  expect(head).toBe('All tests · 78% · 7 failed so far · ~4m left')
  const triangles = [section.querySelector('svg'), section.querySelector('h4 svg')]
  expect(triangles.map((glyph) => glyph?.getAttribute('aria-label'))).toEqual(['Error', 'Error'])
  expect(section.className).toContain('st-error')
  expect(stages.slice(0, 3)).toEqual([
    'Unit tests8,375 passed · 4m 12s',
    'Builddone · 1m 05s',
    'E2E41 of 96 passed · 7 failed'
  ])
  const failedPart = (78 * 7) / (8375 + 41 + 7)
  expect(parts).toEqual([
    `bg-st-done ${78 - failedPart}%`,
    expect.stringMatching(/^test-bar-failed /)
  ])
  expect(section.querySelector('h4')?.textContent).toBe('Failed so far')
  const list = [...section.querySelectorAll('ul[aria-label="Failed so far"] li')].map(
    ({ textContent }) => textContent
  )
  expect(list).toEqual([...failed.slice(0, 5), 'and 2 more'])
})

it("shows a tool Moly cannot read as about N% by the last run's time, with a dashed bar", () => {
  const { head, stages, parts } = shownLiveRow({
    mode: 'time',
    percent: 60,
    leftMs: 6 * MIN,
    stages: [
      stage('command', { status: 'running', elapsedMs: 9 * MIN, mode: 'time', leftMs: 6 * MIN })
    ]
  })
  expect(head).toBe("All tests · about 60% · by the last run's time")
  expect(parts).toEqual(['test-bar-time 60%'])
  expect(stages).toEqual(['Commandrunning 9m · the last run took 15m'])
})

it('shows a first run by what passed and the time so far, with no percentage or bar', () => {
  const { head, stages, parts } = shownLiveRow({
    mode: 'first-run',
    percent: null,
    leftMs: null,
    stages: [
      stage('test', {
        status: 'running',
        elapsedMs: 6 * MIN,
        counts: { passed: 2940, failed: 0, total: null },
        mode: 'first-run',
        percent: null,
        leftMs: null
      })
    ]
  })
  expect(head).toBe('All tests · first run · 6m so far')
  expect(parts).toEqual([])
  expect(stages).toEqual(['Unit tests2,940 passed · 0 failed · total not known yet'])
})

it('shows nothing before the first run and while full runs are off', () => {
  expect(row(board([]))).toBeNull()
  const failed = red(['x'])
  expect(row({ ...failed, settings: { ...failed.settings, runAllTests: 'off' } })).toBeNull()
})

it('says a run is going and stops it from the row', async () => {
  const stopAllTests = vi.fn(async () => {})
  mockMoly({ stopAllTests })
  const section = row(board([], [started]))
  if (!section) throw new Error('Missing All tests row')
  expect(section.textContent).toBe('All tests: running on mainStop')
  await click(button(section, 'Stop'))
  expect(stopAllTests).toHaveBeenCalledWith('p')
})

it('shows a stopped run as stopped, with Run again', () => {
  const section = row(board([], [started, { type: 'full-run-stopped', at, commit: 'c1' }]))
  expect(section?.textContent).toContain('stopped')
  expect(section && button(section, 'Run again')).toBeDefined()
})

it('says when the suite passed and how many tasks merged since', () => {
  const passed: OrchestratorEvent = { type: 'full-run-passed', at }
  expect(row(board([started, passed]))?.textContent).toBe(
    `All tests: passed at ${time} · 3 tasks since`
  )
  expect(row(board([], [started, passed]))?.textContent).toBe(`All tests: passed at ${time}`)
})

it('names the tests that passed only on the second try', () => {
  const passed: OrchestratorEvent = { type: 'full-run-passed', at, flaky: ['a > b', 'c > d'] }
  expect(row(board([], [started, passed]))?.textContent).toBe(
    `All tests: passed at ${time} · flaky: a > b, c > d`
  )
  const many = Array.from({ length: 7 }, (_, index) => `t${index + 1}`)
  const capped = row(board([], [started, { type: 'full-run-passed', at, flaky: many }]))
  expect(capped?.textContent).toBe(
    `All tests: passed at ${time} · flaky: t1, t2, t3, t4, t5 and 2 more`
  )
})

it('says the project has nothing for a full run, not that it passed, with no Run again', () => {
  const section = row(board([], [started, { type: 'full-run-nothing-to-run', at }]))
  expect(section?.textContent).toBe('No full run for this project: set a command in Run all tests')
  expect(section?.querySelector('button')).toBeNull()
})

it('names the first failed tests, counts the rest, and lists the tasks merged since green', () => {
  const failed = Array.from({ length: 12 }, (_, index) => `suite > test ${index + 1}`)
  const section = row(red(failed))
  expect(section?.textContent).toContain(`All tests: failed at ${time}`)
  const list = (name: string): string[] =>
    [...(section?.querySelectorAll(`ul[aria-label="${name}"] li`) ?? [])].map(
      ({ textContent }) => textContent ?? ''
    )
  expect(list('Failed tests')).toEqual([...failed.slice(0, 5), 'and 7 more'])
  expect(list('Merged since the last green run')).toEqual(['Task a', 'Task b', 'Task c'])
})

it('says a run could not run and why, instead of naming failed tests', () => {
  const why = 'The full test run could not run: no copy'
  const section = row(
    board([], [started, { type: 'full-run-failed', at, failed: [why], notRun: true }])
  )
  expect(section?.textContent).toContain(`All tests: could not run at ${time}`)
  expect(section?.textContent).toContain(why)
  expect(section?.querySelector('ul[aria-label="Failed tests"]')).toBeNull()
  expect(section && button(section, 'Run again')).toBeDefined()
})

it('runs the suite again from a red row and shows why it could not', async () => {
  const runAllTestsAgain = vi.fn(async () => {
    throw new Error('Main has no commit yet, so there is nothing to test')
  })
  mockMoly({ runAllTestsAgain })
  const section = row(red(['x']))
  if (!section) throw new Error('Missing All tests row')
  await click(button(section, 'Run again'))
  expect(runAllTestsAgain).toHaveBeenCalledWith('p')
  expect(section.querySelector('[role="alert"]')?.textContent).toBe(
    'Main has no commit yet, so there is nothing to test'
  )
})

it('times a running build against the last run, and says a run is almost done at no time left', () => {
  const { head, stages } = shownLiveRow({
    mode: 'counts',
    percent: 99,
    leftMs: 0,
    stages: [
      stage('test', {
        status: 'done',
        elapsedMs: 4 * MIN,
        counts: { passed: 1234, failed: 0, total: 1234 },
        total: 1234
      }),
      stage('build', { status: 'running', elapsedMs: MIN, mode: 'time', leftMs: MIN })
    ]
  })
  expect(head).toBe('All tests · 99% · almost done')
  expect(stages[1]).toBe('Buildrunning 1m · the last run took 2m')
})

it('marks failures on a dashed bar with a striped part too', () => {
  const { head, parts } = shownLiveRow({
    mode: 'time',
    percent: 60,
    leftMs: 6 * MIN,
    failedTests: ['a > b'],
    stages: [stage('command', { status: 'running', elapsedMs: 9 * MIN, mode: 'time' })]
  })
  expect(head).toBe("All tests · about 60% · 1 failed so far · by the last run's time")
  expect(parts).toEqual(['test-bar-time 60%', expect.stringMatching(/^test-bar-failed /)])
})

it('leaves the progress out once the run is stopped, though the window still holds it', () => {
  const { section } = shownLiveRow(
    { mode: 'counts', percent: 50, leftMs: MIN, stages: [unitTests] },
    [started, { type: 'full-run-stopped', at, commit: 'c1' }]
  )
  expect(section.textContent).toContain('stopped')
  expect(section.querySelector('[role="progressbar"]')).toBeNull()
})
