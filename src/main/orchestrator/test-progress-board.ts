import {
  testOutputReader,
  type TestOutputReader,
  type TestOutputReading
} from '../../shared/orchestrator/test-output-reader'
import {
  runProgress,
  type LiveTestRun,
  type MeasuredStep,
  type StageInput,
  type StepHistory,
  type TestProgress,
  type TestStageName
} from '../../shared/orchestrator/test-progress'
import type { FullRunStep, FullRunWatch } from './full-run'
import type { StepEnd } from './project-tests'
import type { TaskTestPlan } from './test-command'
import type { TestRerun } from './test-rerun'

export const PUBLISH_EVERY_MS = 1000

export interface PlannedStage {
  name: TestStageName
  kind: StageInput['kind']
  key: string
  // The step is the same from one run to the next, so its time and total are kept for the next
  // run; a task's own tests and reruns name files of their own.
  remembered: boolean
}

// What a run tells the board as it goes. Calls after the run ended, or after another run of the same
// project or task took its place, are ignored.
export interface LiveRunWatch {
  // The stages, before the first starts; until then the run shows none.
  planned(stages: readonly PlannedStage[]): void
  // Starts the next stage of the plan: stages run one after another in its order.
  started(): void
  // A line of the running stage's output.
  line(line: string): void
  // What the stage's output told; null for a build, or a call that is ignored.
  ended(run: StepEnd): TestOutputReading | null
  // The run is over, finished or stopped, and leaves the board.
  end(): void
}

interface Stage extends PlannedStage {
  status: StageInput['status']
  startedAt: number
  endedAt: number
  // null for a build, which has no tests to count.
  reader: TestOutputReader | null
}

interface Run {
  projectId: string
  history: StepHistory
  stages: Stage[]
  // The place in the plan of the next stage to start.
  next: number
  running: Stage | null
}

type Group = keyof TestProgress

// The author's own command is a step of its own: another command takes another time.
function fullRunStages(steps: readonly FullRunStep[], command: string | null): PlannedStage[] {
  return steps.map((step) => ({
    name: step,
    kind: step === 'setup' || step === 'build' ? 'build' : 'tests',
    key: step === 'command' ? `full-run:command:${command ?? ''}` : `full-run:${step}`,
    remembered: true
  }))
}

// Feeds a full run's steps to its place on the board.
export function fullRunWatch(live: LiveRunWatch, command: string | null): FullRunWatch {
  return {
    planned: (steps) => live.planned(fullRunStages(steps, command)),
    started: live.started,
    ended: live.ended,
    line: live.line
  }
}

// In the order runPlan runs them. A task's whole-suite command is known by its tool, as its worker
// count changes with the room on this Mac.
export function taskStages(plan: TaskTestPlan, rerun: TestRerun | null): PlannedStage[] {
  const { typecheck, tests } = plan
  return [
    ...(typecheck
      ? [{ name: 'typecheck', kind: 'build', key: 'task:typecheck', remembered: true } as const]
      : []),
    ...(tests.kind === 'none' ? [] : tests.commands).map(([tool], i): PlannedStage =>
      tests.kind === 'all'
        ? { name: 'tests', kind: 'tests', key: `task:all:${tool}`, remembered: true }
        : { name: 'tests', kind: 'tests', key: `task:related:${i}`, remembered: false }
    ),
    ...(rerun?.build
      ? [{ name: 'build', kind: 'build', key: 'task:build', remembered: true } as const]
      : []),
    ...(rerun?.commands ?? []).map((_, i): PlannedStage => ({
      name: 'rerun',
      kind: 'tests',
      key: `task:rerun:${i}`,
      remembered: false
    }))
  ]
}

export interface TestProgressBoardDeps {
  history: (projectId: string) => StepHistory
  measured: (projectId: string, step: MeasuredStep) => void
  publish: (progress: TestProgress) => void
}

// Keeps the progress of the test runs going now in memory and sends it on at most once a second,
// while any run goes and once more after the last one ends, so the window drops it.
export class TestProgressBoard {
  private readonly runs: Record<Group, Map<string, Run>> = {
    fullRuns: new Map(),
    tasks: new Map()
  }
  private timer: NodeJS.Timeout | null = null
  private disposed = false

  constructor(private readonly d: TestProgressBoardDeps) {}

  fullRun(projectId: string): LiveRunWatch {
    return this.open('fullRuns', projectId, projectId)
  }

  task(projectId: string, taskId: string): LiveRunWatch {
    return this.open('tasks', taskId, projectId)
  }

  current(): TestProgress {
    const now = Date.now()
    const group = (runs: Map<string, Run>): Record<string, LiveTestRun> =>
      Object.fromEntries(
        [...runs].flatMap(([id, run]) => (run.stages.length ? [[id, liveRun(run, now)]] : []))
      )
    return { fullRuns: group(this.runs.fullRuns), tasks: group(this.runs.tasks) }
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.runs.fullRuns.clear()
    this.runs.tasks.clear()
    this.disposed = true
  }

  private open(group: Group, id: string, projectId: string): LiveRunWatch {
    const runs = this.runs[group]
    const run: Run = { projectId, history: [], stages: [], next: 0, running: null }
    // A run that starts while Moly quits stays off the board, so no timer outlives it.
    if (!this.disposed) {
      runs.set(id, run)
      this.timer ??= setInterval(() => this.tick(), PUBLISH_EVERY_MS)
    }
    const live = (): boolean => runs.get(id) === run
    return {
      // History is read here, inside the run, so an orchestrator that cannot be read fails the run
      // rather than whoever opened it.
      planned: (stages) => {
        if (!live()) return
        run.history = this.d.history(projectId)
        run.stages = stages.map((stage) => ({
          ...stage,
          status: 'waiting',
          startedAt: 0,
          endedAt: 0,
          reader: stage.kind === 'tests' ? testOutputReader() : null
        }))
      },
      started: () => {
        const stage = run.stages.at(run.next)
        if (!live() || !stage) return
        run.next++
        stage.status = 'running'
        stage.startedAt = Date.now()
        run.running = stage
      },
      line: (line) => {
        if (live()) run.running?.reader?.push(`${line}\n`)
      },
      ended: (end) => {
        const stage = run.running
        if (!live() || !stage) return null
        run.running = null
        stage.status = 'done'
        stage.endedAt = Date.now()
        stage.reader?.end()
        const measured = measuredStep(stage, end)
        if (measured) this.d.measured(run.projectId, measured)
        return stage.reader?.reading() ?? null
      },
      end: () => {
        if (live()) runs.delete(id)
      }
    }
  }

  private tick(): void {
    this.d.publish(this.current())
    if (this.runs.fullRuns.size + this.runs.tasks.size > 0 || !this.timer) return
    clearInterval(this.timer)
    this.timer = null
  }
}

const elapsedOf = (stage: Stage, now: number): number =>
  stage.status === 'waiting' ? 0 : (stage.status === 'done' ? stage.endedAt : now) - stage.startedAt

function liveRun(run: Run, now: number): LiveTestRun {
  const readings = run.stages.map((stage) => stage.reader?.reading() ?? null)
  const inputs: StageInput[] = run.stages.map(({ key, kind, status }, i) => ({
    key,
    kind,
    status,
    elapsedMs: elapsedOf(run.stages[i], now),
    counts: readings[i]?.counts ?? null
  }))
  const { stages: progress, ...whole } = runProgress(inputs, run.history)
  return {
    ...whole,
    stages: run.stages.map(({ name }, i) => {
      const { kind, status, elapsedMs, counts } = inputs[i]
      return { name, kind, status, elapsedMs, counts, ...progress[i] }
    }),
    failedTests: readings.flatMap((reading) => reading?.failedTests ?? [])
  }
}

// A step is kept for the next run once it passed, or once it ran its tests to the end even though
// some failed. A step that broke before it got going, or ran out of time, would leave a total and
// time no later run takes.
function measuredStep(stage: Stage, { passed, code }: StepEnd): MeasuredStep | null {
  if (!stage.remembered || code === null) return null
  const counts = stage.reader?.reading().counts ?? null
  const ran = counts ? counts.passed + counts.failed : 0
  if (!passed && ran === 0) return null
  return {
    key: stage.key,
    total: counts ? (counts.total ?? ran) : null,
    durationMs: stage.endedAt - stage.startedAt
  }
}
