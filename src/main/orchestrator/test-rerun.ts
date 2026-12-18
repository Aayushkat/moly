import {
  e2eTestOf,
  escapedForRegExp,
  singleTestCommand,
  unitTestFile
} from '../../shared/orchestrator/full-run'
import { STEADY_RUNS, type FullRunFailure, type GoalSource } from '../../shared/orchestrator/state'
import { fullRunSteps } from './full-run'
import { commandWords } from './test-command'
import { t } from '../../renderer/src/strings/t'

// After its own tests, a task of a red run's fix goal runs the tests that failed in that run, and a
// task of a steady goal runs its test STEADY_RUNS times. build runs first and passes by its exit
// code. passes: how each of commands tells it passed, by its exit code or by a test passing in its
// output, since a filter that matches no test still exits 0.
export interface TestRerun {
  kind: 'failed' | 'steady'
  build: string[] | null
  commands: string[][]
  passes: 'exit' | 'unit' | 'e2e'
}

const npmRun = (script: string): string[] => ['npm', 'run', script]

// The e2e step starts the app from a build: the full run builds before it unless its script does.
function buildBeforeE2e(packageJson: string): string[] | null {
  return fullRunSteps(packageJson).some(({ step }) => step === 'build') ? npmRun('build') : null
}

export function testRerun(goal: GoalSource, packageJson: string): TestRerun | null {
  if (goal.kind === 'steady-test') return steadyRerun(goal.test, packageJson)
  if (goal.kind !== 'full-run' || !goal.failure) return null
  return failedRerun(goal.failure, packageJson)
}

// The failed tests by file through the step's script; the whole step when any of them cannot be
// told by its file, or the run named none.
function failedRerun(failure: FullRunFailure, packageJson: string): TestRerun | null {
  const rerun = (commands: string[][], build: string[] | null = null): TestRerun => ({
    kind: 'failed',
    build,
    commands,
    passes: 'exit'
  })
  switch (failure.step) {
    case 'command': {
      const words = commandWords(failure.command)
      return words ? rerun([words]) : null
    }
    case 'build':
      return rerun([npmRun(failure.script)])
    case 'test': {
      const files = testFiles(failure.tests, unitTestFile)
      return rerun([[...npmRun(failure.script), ...(files ? ['--', ...files] : [])]])
    }
    case 'e2e': {
      // Playwright takes each file as a regular expression.
      const files = testFiles(failure.tests, (name) => e2eTestOf(name)?.file ?? null)
      return rerun(
        [[...npmRun(failure.script), ...(files ? ['--', ...files.map(escapedForRegExp)] : [])]],
        buildBeforeE2e(packageJson)
      )
    }
  }
}

function testFiles(
  tests: readonly string[],
  fileOf: (name: string) => string | null
): string[] | null {
  const files = tests.map(fileOf)
  return files.length && files.every((file) => file !== null) ? [...new Set(files)] : null
}

// Retries are off, so a run that passes only on a retry fails. An e2e test is found by its titles,
// as a fix may move its line: Playwright matches the project, file, titles and tags joined by spaces.
// Its repeats run one after another after one build. A test that can no longer run alone, as the
// project lost its e2e script, throws: its task must not merge without showing it is steady.
function steadyRerun(test: string, packageJson: string): TestRerun {
  const e2e = e2eTestOf(test)
  const e2eScript = fullRunSteps(packageJson).find(({ step }) => step === 'e2e')?.script
  if (e2e && e2eScript)
    return {
      kind: 'steady',
      build: buildBeforeE2e(packageJson),
      passes: 'e2e',
      commands: [
        [
          ...npmRun(e2eScript),
          '--',
          escapedForRegExp(e2e.file),
          '-g',
          `(?:^| )${escapedForRegExp(e2e.titles.join(' '))}(?: @\\S+)*$`,
          `--repeat-each=${STEADY_RUNS}`,
          '--workers=1',
          '--retries=0'
        ]
      ]
    }
  const single = singleTestCommand(test)
  if (!single) throw new Error(t('orchestrator.steadyTestNotRunnable', { test }))
  return {
    kind: 'steady',
    build: null,
    passes: 'unit',
    commands: Array.from({ length: STEADY_RUNS }, () => [...single, '--retry=0'])
  }
}
