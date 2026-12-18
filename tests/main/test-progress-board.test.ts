import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fullRunWatch,
  PUBLISH_EVERY_MS,
  taskStages,
  TestProgressBoard,
  type PlannedStage
} from '../../src/main/orchestrator/test-progress-board'
import type {
  MeasuredStep,
  StepHistory,
  TestProgress
} from '../../src/shared/orchestrator/test-progress'

const BANNER = ' RUN  v3.2.4 /repo'
const pass = (name: string): string => ` ✓ tests/a.test.ts > ${name}`
const fail = (name: string): string => ` × tests/a.test.ts > ${name}`

const tests: PlannedStage = { name: 'tests', kind: 'tests', key: 'unit', remembered: true }
const build: PlannedStage = { name: 'build', kind: 'build', key: 'build', remembered: true }

let published: TestProgress[]
let measured: { projectId: string; step: MeasuredStep }[]
let history: StepHistory

const board = (): TestProgressBoard =>
  new TestProgressBoard({
    history: () => history,
    measured: (projectId, step) => measured.push({ projectId, step }),
    publish: (progress) => published.push(progress)
  })

beforeEach(() => {
  vi.useFakeTimers()
  published = []
  measured = []
  history = []
})
afterEach(() => {
  vi.useRealTimers()
})

it('keeps a run in memory and sends it on at most once a second', () => {
  const live = board().task('p', 'task')
  live.planned([tests])
  live.started()
  for (const line of [BANNER, pass('one'), fail('two')]) live.line(line)
  vi.advanceTimersByTime(PUBLISH_EVERY_MS - 1)
  expect(published).toEqual([])
  vi.advanceTimersByTime(1)
  live.line(pass('three'))
  live.line(pass('four'))
  vi.advanceTimersByTime(PUBLISH_EVERY_MS - 1)
  expect(published).toHaveLength(1)
  expect(published[0].tasks.task).toMatchObject({
    stages: [{ name: 'tests', status: 'running', counts: { passed: 1, failed: 1 } }],
    failedTests: ['tests/a.test.ts > two']
  })
  vi.advanceTimersByTime(1)
  expect(published[1].tasks.task.stages[0].counts).toMatchObject({ passed: 3, failed: 1 })
})

it('gives the progress at once to a window that asks', () => {
  const progress = board()
  const live = progress.fullRun('p')
  live.planned([tests])
  live.started()
  vi.advanceTimersByTime(300)
  expect(progress.current().fullRuns.p.stages[0]).toMatchObject({
    name: 'tests',
    status: 'running',
    elapsedMs: 300
  })
  expect(published).toEqual([])
})

it('shows a run only once it knows its stages', () => {
  const progress = board()
  progress.fullRun('p')
  expect(progress.current()).toEqual({ fullRuns: {}, tasks: {} })
})

it('estimates from the last run of each step, the total carrying "~"', () => {
  history = [{ key: 'unit', total: 4, durationMs: 4000 }]
  const progress = board()
  const live = progress.task('p', 'task')
  live.planned([tests])
  live.started()
  vi.advanceTimersByTime(1000)
  live.line(BANNER)
  live.line(pass('one'))
  expect(progress.current().tasks.task).toMatchObject({
    mode: 'counts',
    percent: 25,
    leftMs: 3000,
    stages: [{ total: 4, totalApprox: true }]
  })
})

it('drops a run that ended at the next send, then stops sending', () => {
  const live = board().fullRun('p')
  live.planned([tests])
  live.started()
  vi.advanceTimersByTime(PUBLISH_EVERY_MS)
  live.end()
  vi.advanceTimersByTime(PUBLISH_EVERY_MS)
  expect(published.at(-1)).toEqual({ fullRuns: {}, tasks: {} })
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(10 * PUBLISH_EVERY_MS)
  expect(published).toHaveLength(2)
})

it('leaves no timer behind once disposed with a run going', () => {
  const progress = board()
  progress.task('p', 'task').planned([tests])
  progress.dispose()
  expect(vi.getTimerCount()).toBe(0)
  expect(progress.current()).toEqual({ fullRuns: {}, tasks: {} })
})

it('starts no timer for a run that opens while Moly quits', () => {
  const progress = board()
  progress.dispose()
  const live = progress.task('p', 'task')
  live.planned([tests])
  expect(vi.getTimerCount()).toBe(0)
  expect(progress.current()).toEqual({ fullRuns: {}, tasks: {} })
})

it('ignores what a replaced run still says', () => {
  const progress = board()
  const first = progress.task('p', 'task')
  first.planned([tests])
  const second = progress.task('p', 'task')
  second.planned([build])
  first.started()
  first.end()
  expect(progress.current().tasks.task.stages).toMatchObject([{ name: 'build', status: 'waiting' }])
})

describe('what a step leaves for the next run', () => {
  const ranFor = (
    stage: PlannedStage,
    ms: number,
    lines: string[],
    passed: boolean,
    code: number | null = passed ? 0 : 1
  ): void => {
    const live = board().task('p', 'task')
    live.planned([stage])
    live.started()
    vi.advanceTimersByTime(ms)
    lines.forEach(live.line)
    live.ended({ passed, code })
  }

  it('keeps the total and time of a step that ran its tests, failed ones too', () => {
    ranFor(tests, 2500, [BANNER, pass('one'), fail('two')], false)
    expect(measured).toEqual([
      { projectId: 'p', step: { key: 'unit', total: 2, durationMs: 2500 } }
    ])
  })

  it('keeps the time alone of a build that passed', () => {
    ranFor(build, 900, ['built'], true)
    expect(measured).toEqual([
      { projectId: 'p', step: { key: 'build', total: null, durationMs: 900 } }
    ])
  })

  it('keeps nothing of a step that broke before any test ran', () => {
    ranFor(build, 100, [], false)
    ranFor(tests, 100, ['Error: config not found'], false)
    expect(measured).toEqual([])
  })

  it('keeps nothing of a step that ran out of time, whatever it counted by then', () => {
    ranFor(tests, 100, [BANNER, pass('one'), fail('two')], false, null)
    expect(measured).toEqual([])
  })

  it("keeps nothing of a task's own tests, which name files of their own", () => {
    ranFor({ ...tests, remembered: false }, 100, [BANNER, pass('one')], true)
    expect(measured).toEqual([])
  })

  it('keeps nothing of a run stopped while a step ran', () => {
    const live = board().task('p', 'task')
    live.planned([tests])
    live.started()
    live.end()
    live.ended({ passed: true, code: 0 })
    expect(measured).toEqual([])
  })
})

it("feeds a full run's steps to their stages, the author's command keyed by itself", () => {
  const progress = board()
  const watch = fullRunWatch(progress.fullRun('p'), 'make check')
  watch.planned(['command'])
  watch.started()
  watch.line(BANNER)
  watch.line(pass('one'))
  watch.ended({ passed: true, code: 0 })
  expect(progress.current().fullRuns.p.stages).toMatchObject([
    { name: 'command', kind: 'tests', status: 'done', counts: { passed: 1 } }
  ])
  expect(measured[0].step.key).toBe('full-run:command:make check')
})

it('starts the stages in the order planned, the setup and builds timed and the scripts counted', () => {
  const progress = board()
  const watch = fullRunWatch(progress.fullRun('p'), null)
  watch.planned(['setup', 'test', 'build', 'e2e'])
  watch.started()
  watch.ended({ passed: true, code: 0 })
  watch.started()
  expect(
    progress.current().fullRuns.p.stages.map(({ name, kind, status }) => [name, kind, status])
  ).toEqual([
    ['setup', 'build', 'done'],
    ['test', 'tests', 'running'],
    ['build', 'build', 'waiting'],
    ['e2e', 'tests', 'waiting']
  ])
})

it("lays out a task's stages in the order they run, remembering only those alike across tasks", () => {
  const stages = taskStages(
    {
      typecheck: ['npm', 'run', 'typecheck'],
      tests: {
        kind: 'all',
        commands: [['npm', 'test', '--', '--maxWorkers=3']],
        reason: { kind: 'setting' }
      }
    },
    {
      kind: 'failed',
      build: ['npm', 'run', 'build'],
      commands: [['npm', 'run', 'e2e']],
      passes: 'exit'
    }
  )
  expect(stages.map(({ name, key, remembered }) => [name, key, remembered])).toEqual([
    ['typecheck', 'task:typecheck', true],
    ['tests', 'task:all:npm', true],
    ['build', 'task:build', true],
    ['rerun', 'task:rerun:0', false]
  ])
  expect(
    taskStages({ typecheck: null, tests: { kind: 'related', commands: [['vitest']] } }, null)
  ).toEqual([{ name: 'tests', kind: 'tests', key: 'task:related:0', remembered: false }])
})
