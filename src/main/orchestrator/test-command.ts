import {
  TEST_COMMAND_PLACES,
  type TestsPerTask,
  type WholeSuiteReason
} from '../../shared/orchestrator/state'
import { hasScript, testScriptOf } from './flow'

const SOURCE_FILE = /\.[cm]?[jt]sx?$/

const RELATED = {
  vitest: ['npm', 'exec', '--', 'vitest', 'related', '--run', '--passWithNoTests'],
  jest: ['npm', 'exec', '--', 'jest', '--passWithNoTests', '--findRelatedTests']
}

// Only a script that is the bare runner has nothing the related run would lose: a config, project
// or environment in the script is left to the project's own command.
const BARE_RUNNER = /^(?:npx\s+)?(?:node_modules\/\.bin\/)?(vitest|jest)(?:\s+run)?$/

const maxWorkers = (workers: number): string => `--maxWorkers=${workers}`

function runnerOf(packageJson: string): keyof typeof RELATED | null {
  const match = BARE_RUNNER.exec(testScriptOf(packageJson)?.trim() ?? '')
  return match ? (match[1] as keyof typeof RELATED) : null
}

// The command that runs only the tests related to the changed files, through the project's package
// runner as its test script does, on `workers` workers; null when the project's runner cannot say
// which they are, or no changed file is a source file.
export function relatedTestCommand(
  packageJson: string,
  changedFiles: readonly string[],
  workers: number
): string[] | null {
  const files = changedFiles.filter((file) => SOURCE_FILE.test(file))
  const runner = runnerOf(packageJson)
  if (!files.length || !runner) return null
  return [...RELATED[runner], ...files, maxWorkers(workers)]
}

// Go tests a package with the test data under its testdata folders; a .go file in a testdata
// folder is data too. A change counts only in a folder that still holds the project's Go files, so
// a deleted package or a testdata folder outside Go code names no package.
function changedGoPackages(
  changedFiles: readonly string[],
  goPackages: ReadonlySet<string>
): string[] {
  const packages = new Set<string>()
  for (const file of changedFiles) {
    const parts = file.split('/')
    const testdata = parts.indexOf('testdata')
    const dir =
      testdata >= 0
        ? parts.slice(0, testdata).join('/')
        : file.endsWith('.go')
          ? parts.slice(0, -1).join('/')
          : null
    if (dir !== null && goPackages.has(dir)) packages.add(dir)
  }
  return [...packages].sort().map((dir) => (dir ? `./${dir}` : '.'))
}

export function goTestCommand(
  changedFiles: readonly string[],
  goPackages: ReadonlySet<string>
): string[] | null {
  const packages = changedGoPackages(changedFiles, goPackages)
  return packages.length ? ['go', 'test', ...packages] : null
}

// What one task's tests run when the author wrote no command, in the form the author's command
// takes; empty when nothing can be detected.
export function detectedTaskTestCommands(packageJson: string | null, goModule: boolean): string[] {
  const commands: string[] = []
  const runner = runnerOf(packageJson ?? '')
  if (runner) commands.push([...RELATED[runner], TEST_COMMAND_PLACES.files].join(' '))
  if (goModule) commands.push(`go test ${TEST_COMMAND_PLACES.packages}`)
  return commands
}

// Files every test depends on, so a change to one can break tests that import nothing it touched.
// A setup file is known by its usual names; one named otherwise in a test config is caught by
// the batch run.
const SHARED_FILES: readonly RegExp[] = [
  /(?:^|\/)(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/,
  /(?:^|\/)go\.(?:mod|sum|work|work\.sum)$/,
  /^vendor\//,
  /(?:^|\/)(?:vitest|vite|jest)\.(?:config|workspace)\.[cm]?[jt]s$/,
  /(?:^|\/)tsconfig(?:\.[\w-]+)*\.json$/,
  /(?:^|\/)(?:vitest|jest|tests?)[.-]?(?:global[.-]?)?setup\.[cm]?[jt]sx?$/i,
  /(?:^|\/)(?:global[.-]?)?setup[.-]?tests?\.[cm]?[jt]sx?$/i,
  /(?:^|\/)(?:tests?|__tests__|spec)\/(?:.+\/)?(?:global[.-]?)?setup\.[cm]?[jt]sx?$/i
]

export type TaskTests =
  | { kind: 'related'; commands: string[][] }
  | { kind: 'all'; commands: string[][]; reason: WholeSuiteReason }
  | { kind: 'none' }

export interface TaskTestPlan {
  typecheck: string[] | null
  tests: TaskTests
}

export interface TaskTestFacts {
  packageJson: string | null
  changedFiles: readonly string[]
  // Folders holding the project's Go files, '' for the module root; null without a Go module.
  goPackages: ReadonlySet<string> | null
  testsPerTask: TestsPerTask
  // The workers a detected vitest or jest command may use; the author's command is left as written.
  workers: number
  // The author's command for one task's tests, with TEST_COMMAND_PLACES.
  customCommand: string | null
}

export function taskTestPlan(facts: TaskTestFacts): TaskTestPlan {
  return {
    typecheck: hasScript(facts.packageJson, 'typecheck') ? ['npm', 'run', 'typecheck'] : null,
    tests: taskTests(facts)
  }
}

// A task that needs the whole suite in a project without one runs what it can of its own; the
// batch run covers the rest.
function taskTests(facts: TaskTestFacts): TaskTests {
  const reason = wholeSuiteReason(facts)
  const whole = reason ? wholeSuiteCommands(facts) : []
  if (reason && whole.length) return { kind: 'all', commands: whole, reason }
  const related = relatedCommands(facts)
  return related.length ? { kind: 'related', commands: related } : { kind: 'none' }
}

function wholeSuiteReason(facts: TaskTestFacts): WholeSuiteReason | null {
  if (facts.testsPerTask === 'all') return { kind: 'setting' }
  const file = facts.changedFiles.find((path) => SHARED_FILES.some((shared) => shared.test(path)))
  return file === undefined ? null : { kind: 'shared-file', file }
}

// The `--` hands the flag through npm to a test script that is the bare runner; any other script
// is left to the project.
function wholeSuiteCommands({ packageJson, goPackages, workers }: TaskTestFacts): string[][] {
  return [
    hasScript(packageJson, 'test')
      ? ['npm', 'test', ...(runnerOf(packageJson ?? '') ? ['--', maxWorkers(workers)] : [])]
      : null,
    goPackages ? ['go', 'test', './...'] : null
  ].filter((command) => command !== null)
}

// The words of a command the author typed; null when it has none.
export function commandWords(command: string | null): string[] | null {
  const words = command?.split(/\s+/).filter(Boolean)
  return words?.length ? words : null
}

// The author's command takes the place of the detected ones and gets every changed file: only it
// knows which of them its runner can take.
function relatedCommands(facts: TaskTestFacts): string[][] {
  const { changedFiles, customCommand, packageJson, goPackages, workers } = facts
  if (!changedFiles.length) return []
  const custom = commandWords(customCommand)
  if (custom) {
    const packages = goPackages ? changedGoPackages(changedFiles, goPackages) : []
    // Without a package to name, go test would test the folder it runs in.
    if (!packages.length && custom.some((word) => word.includes(TEST_COMMAND_PLACES.packages)))
      return []
    const places = new Map<string, readonly string[]>([
      [TEST_COMMAND_PLACES.files, changedFiles],
      [TEST_COMMAND_PLACES.packages, packages]
    ])
    return [
      custom.flatMap(
        (word) =>
          places.get(word) ?? [
            word
              .replaceAll(TEST_COMMAND_PLACES.files, changedFiles.join(' '))
              .replaceAll(TEST_COMMAND_PLACES.packages, packages.join(' '))
          ]
      )
    ]
  }
  return [
    relatedTestCommand(packageJson ?? '', changedFiles, workers),
    goPackages && goTestCommand(changedFiles, goPackages)
  ].filter((command) => command !== null)
}
