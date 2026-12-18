import { shorten } from '../../shared/latest-sentence'
import type { OrchestratorState } from '../../shared/orchestrator/state'
import {
  failedCount,
  type LiveStage,
  type LiveTestRun,
  type RanStage,
  type TestStageName
} from '../../shared/orchestrator/test-progress'
import { messageTimeLabel } from '../../renderer/src/format'
import { tEnglish } from '../../renderer/src/strings/t'

// A red run can name thousands of tests, or hold a long output tail; the status stays small.
export const TESTS_LISTED = 10
const TEST_NAME_MAX = 200

interface StageCounts {
  stage: string
  // Present once the tool's output was counted.
  passed?: number
  failed?: number
}

interface LiveStageStatus extends StageCounts {
  status: LiveStage['status']
  seconds: number
  // null while the total is not known; approx: known only from the last run of the step.
  total?: number | null
  totalApprox?: true
}

export interface TestsStatus {
  // The full run on main going now.
  running: {
    commit: string
    // The tasks merged since the last green run, which a pass covers.
    covers: number
    // null on a first run, with no past run to measure against, and before the stages start.
    percent: number | null
    measured: string
    secondsLeft: number | null
    stages: LiveStageStatus[]
    failedSoFar: number
    // The first of those that failed, in the order they failed.
    failedTests: string[]
  } | null
  // The commit whose run the author stopped; no run starts on it by itself.
  stopped?: string
  last: {
    result: string
    at: string
    commit: string
    // A pass's count of the tasks it covered.
    covered?: number
    // The tasks merged since it ran, which it did not test.
    mergedSince: number
    // Its stages that started, in order; absent for runs recorded before stages were kept.
    stages?: StageCounts[]
    // The failing tests' names, or the end of the output when none could be told apart.
    failedTests?: string[]
    failedTestsOmitted?: number
    flaky?: string[]
    reason?: string
  } | null
}

// Rounded up, so a stage still running never has 0 seconds left.
const seconds = (ms: number): number => Math.ceil(ms / 1000)

const listed = (names: readonly string[]): string[] =>
  names.slice(0, TESTS_LISTED).map((name) => shorten(name, TEST_NAME_MAX))

const stageLabel = (name: TestStageName): string => tEnglish(`orchestrator.testStage.${name}`)

// A finished run's stages name no command: the author may have changed it since.
function stageCounts(stage: string, counts: RanStage['counts']): StageCounts {
  return { stage, ...(counts ? { passed: counts.passed, failed: counts.failed } : {}) }
}

// The running author's own command is named by the command itself.
function liveStageName(state: OrchestratorState, name: TestStageName): string {
  const command = state.settings.fullRunCommand
  return name === 'command' && command !== null ? command : stageLabel(name)
}

function liveStageStatus(state: OrchestratorState, stage: LiveStage): LiveStageStatus {
  const { status, elapsedMs, counts, total, totalApprox } = stage
  return {
    ...stageCounts(liveStageName(state, stage.name), counts),
    status,
    seconds: seconds(elapsedMs),
    ...(counts ? { total, ...(totalApprox ? { totalApprox: true as const } : {}) } : {})
  }
}

// live: the run's progress on the board, absent until its stages are planned.
function runningStatus(
  state: OrchestratorState,
  { commit, covers }: { commit: string; covers: string[] },
  live: LiveTestRun | undefined
): NonNullable<TestsStatus['running']> {
  return {
    commit,
    covers: covers.length,
    percent: live?.percent ?? null,
    measured: tEnglish(`orchestrator.agent.tests.measured.${live?.mode ?? 'starting'}`),
    secondsLeft: live?.leftMs == null ? null : seconds(live.leftMs),
    stages: live?.stages.map((stage) => liveStageStatus(state, stage)) ?? [],
    failedSoFar: live ? failedCount(live) : 0,
    failedTests: listed(live?.failedTests ?? [])
  }
}

function lastStatus(state: OrchestratorState, now: Date): TestsStatus['last'] {
  const { last, mergedSinceRun } = state.fullRun
  if (!last) return null
  const { result, commit, failed, notRun, flaky, covered, stages } = last
  const said = {
    result: tEnglish(`orchestrator.agent.tests.result.${notRun ? 'notRun' : result}`),
    at: messageTimeLabel(last.at, now, tEnglish),
    commit,
    mergedSince: mergedSinceRun.length,
    ...(stages
      ? { stages: stages.map(({ name, counts }) => stageCounts(stageLabel(name), counts)) }
      : {})
  }
  if (notRun) return { ...said, reason: shorten(failed.join('\n'), TEST_NAME_MAX) }
  switch (result) {
    case 'green':
      return {
        ...said,
        ...(covered === undefined ? {} : { covered }),
        ...(flaky ? { flaky: listed(flaky) } : {})
      }
    case 'red':
      return {
        ...said,
        failedTests: listed(failed),
        ...(failed.length > TESTS_LISTED
          ? { failedTestsOmitted: failed.length - TESTS_LISTED }
          : {})
      }
    case 'nothing-to-run':
      return said
  }
}

export function testsStatus(
  state: OrchestratorState,
  live: LiveTestRun | undefined,
  now: Date
): TestsStatus {
  const { running, stopped } = state.fullRun
  return {
    running: running ? runningStatus(state, running, live) : null,
    ...(stopped ? { stopped } : {}),
    last: lastStatus(state, now)
  }
}
