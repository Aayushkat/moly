import type { TestCounts } from './test-output-reader'

interface PastRun {
  // null when that run's tests could not be counted.
  total: number | null
  durationMs: number
}

// What the last finished run of one step took; key names the step as StageInput.key does.
export interface MeasuredStep extends PastRun {
  key: string
}

// A list rather than a map keyed by step: a map key would appear in the parse error's field path,
// and a key can hold the author's command.
export type StepHistory = readonly MeasuredStep[]

const lastRunOf = (history: StepHistory, key: string): PastRun | undefined =>
  history.find((step) => step.key === key)

export interface StageInput {
  key: string
  // A build has no tests to count; it is measured by time alone.
  kind: 'tests' | 'build'
  status: 'waiting' | 'running' | 'done'
  elapsedMs: number
  // null when the tool's output cannot be read.
  counts: TestCounts | null
}

// counts: tests done of a total. time: the last run's time alone, shown as "about N%". first-run:
// no past run to measure against, so no percentage.
export type ProgressMode = 'counts' | 'time' | 'first-run'

export interface ProgressView {
  mode: ProgressMode
  // Whole percent, below 100 until the work is done.
  percent: number | null
  leftMs: number | null
}

export interface StageProgress extends ProgressView {
  total: number | null
  // The total is known only from the last run, shown with "~".
  totalApprox: boolean
}

// The run reads as counts only once a stage was counted and no running test tool goes unread; a
// build measured by time does not make it "about".
export interface RunProgress extends ProgressView {
  stages: StageProgress[]
}

interface Measure {
  mode: ProgressMode
  fraction: number
  leftMs: number
  total: number | null
  totalApprox: boolean
}

// Rounded, so 312 of 340 reads 92; below 100 until the work is whole.
const percentOf = (fraction: number, whole: boolean): number =>
  whole ? 100 : Math.min(99, Math.round(fraction * 100))

function byCounts(stage: StageInput, last: PastRun): Measure | null {
  if (!stage.counts) return null
  const { passed, failed, total: named } = stage.counts
  const total = named ?? last.total
  if (total === null || total === 0) return null
  const done = passed + failed
  const leftMs =
    done > 0 ? (stage.elapsedMs * (total - done)) / done : last.durationMs - stage.elapsedMs
  return {
    mode: 'counts',
    fraction: done / total,
    leftMs: Math.max(0, Math.round(leftMs)),
    total,
    totalApprox: named === null
  }
}

function byTime(stage: StageInput, last: PastRun): Measure {
  return {
    mode: 'time',
    fraction: last.durationMs === 0 ? 1 : stage.elapsedMs / last.durationMs,
    leftMs: Math.max(0, last.durationMs - stage.elapsedMs),
    total: null,
    totalApprox: false
  }
}

function measure(stage: StageInput, last: PastRun): Measure {
  const measured = byCounts(stage, last) ?? byTime(stage, last)
  if (stage.status === 'done') return { ...measured, fraction: 1, leftMs: 0 }
  if (stage.status === 'waiting') return { ...measured, fraction: 0, leftMs: last.durationMs }
  return measured
}

function view(stage: StageInput, measured: Measure | null): StageProgress {
  const done = stage.status === 'done'
  if (!measured)
    return {
      mode: 'first-run',
      percent: done ? 100 : null,
      leftMs: done ? 0 : null,
      total: stage.counts?.total ?? null,
      totalApprox: false
    }
  const { mode, fraction, leftMs, total, totalApprox } = measured
  return { mode, percent: percentOf(fraction, done), leftMs, total, totalApprox }
}

export function stageProgress(stage: StageInput, history: StepHistory): StageProgress {
  const last = lastRunOf(history, stage.key)
  return view(stage, last ? measure(stage, last) : null)
}

// Stages weigh by how long they took last time, since a build has no count to weigh by. A stage
// with no past run leaves its weight and time unknown, so the run gets no percentage.
export function runProgress(stages: readonly StageInput[], history: StepHistory): RunProgress {
  const past = stages.flatMap((stage) => lastRunOf(history, stage.key) ?? [])
  if (past.length < stages.length)
    return {
      mode: 'first-run',
      percent: null,
      leftMs: null,
      stages: stages.map((stage) => stageProgress(stage, history))
    }
  const measures = stages.map((stage, i) => measure(stage, past[i]))
  const weights = past.map((last) => Math.max(1, last.durationMs))
  const weight = weights.reduce((sum, w) => sum + w, 0)
  const fraction =
    measures.reduce((sum, m, i) => sum + Math.min(1, m.fraction) * weights[i], 0) /
    Math.max(1, weight)
  const counted = stages.some(
    (stage, i) => stage.status !== 'waiting' && measures[i].mode === 'counts'
  )
  const unread = stages.some(
    (stage, i) =>
      stage.kind === 'tests' && stage.status === 'running' && measures[i].mode === 'time'
  )
  return {
    mode: counted && !unread ? 'counts' : 'time',
    percent: percentOf(
      fraction,
      stages.every(({ status }) => status === 'done')
    ),
    leftMs: measures.reduce((sum, m) => sum + m.leftMs, 0),
    stages: stages.map((stage, i) => view(stage, measures[i]))
  }
}

// setup to command are the full run's steps; typecheck, tests, build and rerun are a task's.
export const TEST_STAGE_NAMES = [
  'setup',
  'command',
  'test',
  'build',
  'e2e',
  'typecheck',
  'tests',
  'rerun'
] as const
export type TestStageName = (typeof TEST_STAGE_NAMES)[number]

export interface LiveStage
  extends StageProgress, Pick<StageInput, 'kind' | 'status' | 'elapsedMs' | 'counts'> {
  name: TestStageName
}

// A test run while it goes, as the window shows it; it is gone once the run ends or is stopped.
export interface LiveTestRun extends ProgressView {
  stages: LiveStage[]
  // In the order they failed, across its stages.
  failedTests: string[]
}

export interface TestProgress {
  // By project id: the whole suite on main's tip.
  fullRuns: Record<string, LiveTestRun>
  // By orchestrator task id: a task's round of tests.
  tasks: Record<string, LiveTestRun>
}

// Failures a tool counted without naming them count too.
export function failedCount(run: LiveTestRun): number {
  const counted = run.stages.reduce((sum, { counts }) => sum + (counts?.failed ?? 0), 0)
  return Math.max(counted, run.failedTests.length)
}

// A stage that started, with what its tool counted; null when its output could not be counted.
export interface RanStage {
  name: TestStageName
  counts: { passed: number; failed: number } | null
}

export function ranStages(run: LiveTestRun | undefined): RanStage[] {
  return (run?.stages ?? [])
    .filter(({ status }) => status !== 'waiting')
    .map(({ name, counts }) => ({
      name,
      counts: counts ? { passed: counts.passed, failed: counts.failed } : null
    }))
}

export const NO_TEST_PROGRESS: TestProgress = { fullRuns: {}, tasks: {} }
