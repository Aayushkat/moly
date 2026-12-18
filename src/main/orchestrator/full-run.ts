import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import type { FullRunFailure } from '../../shared/orchestrator/state'
import {
  e2eRerunPassed,
  FULL_RUN_DIRECTORY_PREFIX,
  namedFailedTests,
  rerunnableE2eFailures,
  rerunnableFailures,
  rerunPassed,
  singleE2eCommand,
  singleTestCommand
} from '../../shared/orchestrator/full-run'
import { inTemporaryWorktree } from '../temporary-worktree'
import { readInWorktree } from '../worktree-fs'
import { shellCommand, wordsCommand, type CommandShell } from './command-shell'
import { detectedSetupCommand } from './dependency-setup'
import { hasScript, scriptsOf } from './flow'
import { FULL_RUN_OUTPUT_TAIL, runProjectTests, type StepEnd, type TestRun } from './project-tests'
import { commandWords } from './test-command'

export type ScriptStep = 'test' | 'build' | 'e2e'
export type FullRunStep = 'setup' | 'command' | ScriptStep

// What the run goes through as it goes, its steps starting in the order planned. Only a step's own
// run is read: it ends before the single tests it runs again to tell flaky from broken, which stay
// out of its lines and its time.
export interface FullRunWatch {
  planned(steps: readonly FullRunStep[]): void
  started(): void
  ended(run: StepEnd): void
  line(line: string): void
}

// command: the author's own command, run instead of the project's scripts.
type FailedStep =
  { step: 'setup' } | { step: 'command'; command: string } | { step: ScriptStep; script: string }

// failedTests: the tests that failed twice, when the run re-ran them.
export type FailedRun = { kind: 'failed'; output: string; failedTests?: string[] } & FailedStep

export type FullRunResult =
  // flaky: tests that failed once and passed when run again alone.
  | { kind: 'passed'; flaky?: string[] }
  | FailedRun
  // The commit has no package.json, or no test, build or e2e script in it.
  | { kind: 'nothing-to-run' }

const E2E_SCRIPTS = ['e2e', 'test:e2e']
const RUNS_BUILD = /\bnpm run build(?![\w:-])/

// The scripts of the full run, in order. A build the e2e script already runs is not run twice.
export function fullRunSteps(packageJson: string): { step: ScriptStep; script: string }[] {
  const scripts = scriptsOf(packageJson)
  const e2e = E2E_SCRIPTS.find((name) => name in scripts)
  const steps: { step: ScriptStep; script: string }[] = []
  if (hasScript(packageJson, 'test')) steps.push({ step: 'test', script: 'test' })
  if ('build' in scripts && !(e2e && RUNS_BUILD.test(scripts[e2e])))
    steps.push({ step: 'build', script: 'build' })
  if (e2e) steps.push({ step: 'e2e', script: e2e })
  return steps
}

// The setting wins, then the commit's lockfile; a package.json without a lockfile gets npm install.
export function fullRunSetupCommand(setting: string | null, files: readonly string[]): string {
  return setting ?? detectedSetupCommand(files) ?? 'npm install'
}

// Runs the author's command, or else the project's test, build and e2e scripts, in a temporary copy
// of the commit, and removes the copy whether the run passed, failed or was stopped. A stop rejects with the signal's reason.
export function runFullRun(o: {
  repoPath: string
  commit: string
  setupCommand: string | null
  fullRunCommand: string | null
  env: NodeJS.ProcessEnv
  shell: CommandShell
  signal: AbortSignal
  watch: FullRunWatch
}): Promise<FullRunResult> {
  const { watch } = o
  const copy = {
    ...o,
    prefix: FULL_RUN_DIRECTORY_PREFIX,
    failed: (reason: string) => t('orchestrator.fullRun.worktreeFailed', { reason })
  }
  return inTemporaryWorktree(copy, async (worktree) => {
    // The batch run runs below the tasks' priority.
    const run = (words: string[], onLine?: (line: string) => void): Promise<TestRun> =>
      runProjectTests(wordsCommand(words, o.shell), {
        cwd: worktree,
        env: o.env,
        signal: o.signal,
        tailChars: FULL_RUN_OUTPUT_TAIL,
        onLine,
        lowPriority: true
      })

    const custom = commandWords(o.fullRunCommand)
    if (custom) {
      watch.planned(['command'])
      watch.started()
      const result = await run(custom, watch.line)
      watch.ended(result)
      return result.passed
        ? { kind: 'passed' }
        : { kind: 'failed', step: 'command', command: custom.join(' '), output: result.output }
    }

    const packageJsonPath = join(worktree, 'package.json')
    if (!existsSync(packageJsonPath)) return { kind: 'nothing-to-run' }
    const packageJson = await readFile(packageJsonPath, 'utf8')
    try {
      JSON.parse(packageJson)
    } catch (error) {
      throw new Error(t('orchestrator.fullRun.badPackageJson'), { cause: error })
    }
    const steps = fullRunSteps(packageJson)
    if (!steps.length) return { kind: 'nothing-to-run' }

    watch.planned(['setup', ...steps.map(({ step }) => step)])
    watch.started()
    const setup = await runSetup({ ...o, worktree, lowPriority: true, onLine: watch.line })
    watch.ended(setup)
    if (!setup.passed) return { kind: 'failed', step: 'setup', output: setup.output }

    const flaky: string[] = []
    for (const { step, script } of steps) {
      watch.started()
      const result = await run(['npm', 'run', script], watch.line)
      watch.ended(result)
      if (result.passed) continue
      const names =
        step === 'test'
          ? rerunnableFailures(result.output)
          : step === 'e2e'
            ? rerunnableE2eFailures(result.output)
            : []
      if (!names.length) return { kind: 'failed', step, script, output: result.output }
      const stillFailing: string[] = []
      for (const name of names) {
        const command = step === 'e2e' ? singleE2eCommand(script, name) : singleTestCommand(name)
        const passed = step === 'e2e' ? e2eRerunPassed : rerunPassed
        if (command && passed(await run(command))) flaky.push(name)
        else stillFailing.push(name)
      }
      if (stillFailing.length)
        return { kind: 'failed', step, script, output: result.output, failedTests: stillFailing }
    }
    return flaky.length ? { kind: 'passed', flaky } : { kind: 'passed' }
  })
}

// What a red run's fix goal keeps of it; nothing when the install before the steps failed.
export function fullRunFailure(run: FailedRun): FullRunFailure | undefined {
  switch (run.step) {
    case 'setup':
      return undefined
    case 'command':
      return { step: 'command', command: run.command }
    case 'build':
      return { step: 'build', script: run.script }
    case 'test':
    case 'e2e':
      return {
        step: run.step,
        script: run.script,
        tests: run.failedTests ?? namedFailedTests(run.output)
      }
  }
}

// Installs the dependencies of a temporary copy. The setting is the author's own shell command, so
// it may chain commands or set variables.
export async function runSetup(o: {
  setupCommand: string | null
  worktree: string
  env: NodeJS.ProcessEnv
  shell: CommandShell
  signal: AbortSignal
  lowPriority?: boolean
  onLine?: (line: string) => void
}): Promise<TestRun> {
  const command = fullRunSetupCommand(o.setupCommand, await readdir(o.worktree))
  return runProjectTests(shellCommand(command, o.shell), {
    cwd: o.worktree,
    env: { ...o.env, npm_config_audit: 'false', npm_config_fund: 'false' },
    signal: o.signal,
    tailChars: FULL_RUN_OUTPUT_TAIL,
    onLine: o.onLine,
    lowPriority: o.lowPriority
  })
}

// What the batch run runs when the author wrote no command; empty when the project has no
// package.json, or no test, build or e2e script in it.
export async function readFullRunSteps(repoPath: string): Promise<string[]> {
  const packageJson = await readInWorktree(repoPath, 'package.json')
  if (!packageJson) return []
  return fullRunSteps(packageJson.toString('utf8')).map(({ script }) => `npm run ${script}`)
}
