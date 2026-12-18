import { tEnglish } from '../../renderer/src/strings/t'
import { mergeable, waitsForAccept } from './merging'
import { doneForDependents } from './queue'
import { PLAYWRIGHT_FAIL, VITEST_CROSS, VITEST_FAIL, plainLine } from './test-output-lines'
import {
  FULL_RUN_EVERY,
  type GoalSource,
  type OrchestratorGoal,
  type OrchestratorState,
  type OrchestratorTask
} from './state'
import { splitLines } from '../lines'

export type FullRunReason = 'work-stopped' | 'every-n-tasks' | 'before-send'

export interface FullRunContext {
  mainCommit: string
  beforeSend: boolean
}

function working(
  state: OrchestratorState,
  task: OrchestratorTask,
  done: ReadonlySet<string>
): boolean {
  if (task.step === 'planning')
    return task.status === 'queued' && task.dependsOn.every((id) => done.has(id))
  if (task.step === 'ready') return !waitsForAccept(state, task)
  if (task.step !== 'building' && task.step !== 'checking') return false
  return ['running', 'queued', 'waits-until', 'waits-connection'].includes(task.status)
}

// Why the whole suite should run now, or null when it should not. Merges since the last run only
// count when they moved main past the commit that run tested.
export function fullRunDue(
  state: OrchestratorState,
  context: FullRunContext
): FullRunReason | null {
  if (state.fullRun.last?.commit === context.mainCommit) return null
  if (state.fullRun.stopped === context.mainCommit) return null
  return fullRunWanted(state, context.beforeSend)
}

// Why the whole suite should run, should main have moved past the last run's commit.
export function fullRunWanted(state: OrchestratorState, beforeSend: boolean): FullRunReason | null {
  const { runAllTests } = state.settings
  const { running, last, mergedSinceRun } = state.fullRun
  if (runAllTests === 'off' || running) return null
  if (beforeSend) return 'before-send'
  if (runAllTests === 'stops-and-every-10' && mergedSinceRun.length >= FULL_RUN_EVERY)
    return 'every-n-tasks'
  const done = doneForDependents(state)
  if (state.tasks.some((task) => working(state, task, done))) return null
  return last || mergedSinceRun.length > 0 ? 'work-stopped' : null
}

// The tasks merged since the last green run, in the order they merged.
export function mergedSinceGreen(state: OrchestratorState): OrchestratorTask[] {
  return state.fullRun.mergedSinceGreen.flatMap(
    (id) => state.tasks.find((task) => task.id === id) ?? []
  )
}

// The goal a red run opened, while any of its work is not in main yet.
export function openFixGoal(state: OrchestratorState): OrchestratorGoal | undefined {
  return state.goals.find(
    ({ source, finishedAt, dropped }) => source.kind === 'full-run' && !finishedAt && !dropped
  )
}

// A goal fixing a red run that failed at its e2e step, whose tests start the app.
export function fixesFailedE2e(source: GoalSource): boolean {
  return source.kind === 'full-run' && source.failure?.step === 'e2e'
}

// Only an open goal holds a test back: a test flaky again after its goal finished or was cancelled
// is still unsteady, so it gets a new one.
export function testsToSteady(state: OrchestratorState, flaky: readonly string[]): string[] {
  const steadying = new Set(
    state.goals.flatMap(({ source, finishedAt }) =>
      source.kind === 'steady-test' && !finishedAt ? [source.test] : []
    )
  )
  return [...new Set(flaky)].filter((test) => !steadying.has(test))
}

function fixesFullRun(state: OrchestratorState, task: OrchestratorTask): boolean {
  return state.goals.some(({ id, source }) => id === task.goalId && source.kind === 'full-run')
}

// A task goes to GitHub only once the whole suite passed on the tip of main it is sent onto, or a
// run found nothing to run there. The fix of a red run is exempt, as the run cannot turn green
// before the fix is in main.
export function sendRefusal(
  state: OrchestratorState,
  task: OrchestratorTask,
  mainCommit: string
): string | null {
  const { last } = state.fullRun
  if (state.settings.runAllTests === 'off' || fixesFullRun(state, task)) return null
  if ((last?.result === 'green' || last?.result === 'nothing-to-run') && last.commit === mainCommit)
    return null
  return tEnglish('orchestrator.fullRun.sendWaits')
}

// Work waits to be sent to GitHub: a tested task that is not the fix of a red run.
export function waitsToSend(state: OrchestratorState): boolean {
  return state.tasks.some((task) => mergeable(task) && !fixesFullRun(state, task))
}

// What the fix of a red run is asked to do: the failed tests with what the run said about each, and
// the tasks that may have broken them.
export function fixGoalText(
  state: OrchestratorState,
  failed: readonly string[],
  output: string | null
): string {
  const tasks = mergedSinceGreen(state).map(({ title }) => `- ${title}`)
  return tEnglish('orchestrator.fullRun.fixGoal', {
    failed: failureReport(output, failed),
    tasks: tasks.length ? tasks.join('\n') : tEnglish('orchestrator.fullRun.noTasksSince')
  })
}

const TAIL_LINES = 10
// The name of the temporary worktree a full run runs in starts with this.
export const FULL_RUN_DIRECTORY_PREFIX = 'moly-full-run-'

// The summary's name for a vitest failure wins over its list's.
const FAIL_PATTERNS = [VITEST_FAIL, VITEST_CROSS, PLAYWRIGHT_FAIL]

function outputLines(outputTail: string): string[] {
  return splitLines(outputTail).map(plainLine)
}

function namedFailures(lines: readonly string[]): string[] {
  for (const pattern of FAIL_PATTERNS) {
    const names = new Set(lines.flatMap((line) => pattern.exec(line)?.[1].trim() ?? []))
    if (names.size > 0) return [...names]
  }
  return []
}

// The failing tests a vitest or playwright run names in the end of its output; empty when it names none.
export function namedFailedTests(outputTail: string): string[] {
  return namedFailures(outputLines(outputTail))
}

export function hasNamedFailures(outputTail: string): boolean {
  return namedFailedTests(outputTail).length > 0
}

// Names of the failing tests found in the end of a run's output. The names are a best effort: when
// none can be told apart, the last lines of the output stand in, so a red run never shows nothing.
export function failedTests(outputTail: string): string[] {
  const lines = outputLines(outputTail)
  const names = namedFailures(lines)
  if (names.length > 0) return names
  return lines
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-TAIL_LINES)
}

const SHOWN_FAILURES = 10
const DETAIL_TAIL_LINES = 5
const DETAIL_LINE_CHARS = 200
const ASSERTION = /^(?:\w*Error\b|expect\()|\bExpected\b|\bReceived\b/
const BLOCK_END =
  /^(?:Test Files|Tests|Duration)\s|^\d+ (?:failed|passed|flaky|skipped)\b|^[⎯─]{3,}/

// A header line of a failure block, or null. Vitest repeats each name in a "FAIL" line above its
// details; playwright numbers them.
function blockName(line: string): string | null {
  const text = line.trim()
  for (const pattern of [VITEST_FAIL, PLAYWRIGHT_FAIL]) {
    const name = pattern.exec(text)?.[1]
    if (name) return name.trim()
  }
  return null
}

// The nonblank lines of one test's failure block, without box characters or trailing spaces.
function failureBlock(lines: readonly string[], name: string): string[] {
  const start = lines.findIndex((line) => blockName(line) === name)
  if (start < 0) return []
  const body: string[] = []
  for (const line of lines.slice(start + 1)) {
    const text = line.replace(/[│┃┆┊╎]/g, '').trimEnd()
    if (blockName(line) !== null) {
      // Tests failing alike are listed one header after another above one shared block.
      if (body.length > 0) break
      continue
    }
    if (BLOCK_END.test(text.trim())) break
    if (text.trim()) body.push(text)
  }
  return body
}

const FRAME_WINDOW = 2
const ERROR_LINES = 16
const DIFF_CONTEXT = 2
// A numbered code-frame line ("> 153 |  code" in playwright, "12|  code" in vitest) and the caret
// line under the failing one; where the failure happened ("❯ [fn] file:1:2" in vitest,
// "at [fn (]file:1:2[)]" in playwright).
const FRAME_LINE = /^(>)?\s*(\d+)\s*\|(.*)$/
const FRAME_CARET = /^\|\s*\^?$/
const LOCATION = /^(?:❯|at)\s+(?:.*\s)?\(?([^\s()]+:(\d+):\d+)\)?$/
const DIFF_HEADER = /^[-+] (?:Expected|Received)\b/
const DIFF_CHANGE = /^[-+]/
// Playwright names files by their absolute path in the run's temporary worktree.
const RUN_DIRECTORY = new RegExp(`^.*/${FULL_RUN_DIRECTORY_PREFIX}[^/]+/`)

// What the run said about the error up to its call log, where it failed and the code around the
// failing line; null when the block has no code frame that tells which line failed. The error keeps
// its indentation within the block, so a diff's nesting still reads.
function codeFrameDetail(block: readonly string[]): string[] | null {
  const body = block.map((line) => line.trim())
  const start = body.findIndex((line) => FRAME_LINE.test(line))
  if (start < 0) return null
  const frame: { marked: boolean; number: string; code: string }[] = []
  for (const line of body.slice(start)) {
    const match = FRAME_LINE.exec(line)
    if (match) frame.push({ marked: match[1] === '>', number: match[2], code: match[3] })
    else if (!FRAME_CARET.test(line)) break
  }
  const marked = frame.findIndex(({ marked }) => marked)
  const candidates = marked >= 0 ? [frame[marked]] : frame
  const location = body
    .map((line) => LOCATION.exec(line))
    .find((match) => match !== null && candidates.some(({ number }) => number === match[2]))
  const failing = marked >= 0 ? marked : frame.findIndex(({ number }) => number === location?.[2])
  if (failing < 0) return null
  const window = frame.slice(Math.max(0, failing - FRAME_WINDOW), failing + FRAME_WINDOW + 1)
  const width = Math.max(...window.map(({ number }) => number.length))
  const callLog = body.slice(0, start).findIndex((line) => line.startsWith('Call log:'))
  const indent = block[0].length - body[0].length
  const said = block
    .slice(0, callLog < 0 ? start : callLog)
    .filter((line) => !LOCATION.test(line.trim()))
    .map((line) => line.slice(Math.min(indent, line.length - line.trimStart().length)))
  const error = cappedError(shortDiff(said))
  return [
    ...error.map(clipped),
    ...(location ? [clippedLocation(location[1].replace(RUN_DIRECTORY, ''))] : []),
    ...window.map((line) =>
      clipped(`${line === frame[failing] ? '>' : ' '} ${line.number.padStart(width)} |${line.code}`)
    )
  ]
}

// A diff below its "- Expected" and "+ Received" headers keeps its changed lines and a few lines
// around each; "…" stands for unchanged lines left out between them.
function shortDiff(lines: readonly string[]): string[] {
  const body = lines.findLastIndex((line) => DIFF_HEADER.test(line)) + 1
  if (body === 0) return [...lines]
  const kept = lines.flatMap((_, index) =>
    index < body ||
    lines
      .slice(Math.max(body, index - DIFF_CONTEXT), index + DIFF_CONTEXT + 1)
      .some((line) => DIFF_CHANGE.test(line))
      ? [index]
      : []
  )
  return kept.flatMap((index, at) =>
    at > 0 && kept[at - 1] >= body && index > kept[at - 1] + 1
      ? ['…', lines[index]]
      : [lines[index]]
  )
}

// At most ERROR_LINES lines, "…" ending a cut. The cut keeps a change's '-' and '+' lines together,
// unless the first change alone is too long.
function cappedError(lines: readonly string[]): string[] {
  if (lines.length <= ERROR_LINES) return [...lines]
  const isChange = (line: string): boolean => DIFF_CHANGE.test(line) && !DIFF_HEADER.test(line)
  let end = ERROR_LINES - 1
  let run = end
  while (run > 0 && isChange(lines[run]) && isChange(lines[run - 1])) run--
  if (run < end && lines.slice(0, run).some(isChange)) end = run
  if (lines[end - 1] === '…') end--
  return [...lines.slice(0, end), '…']
}

const clipped = (line: string): string => line.slice(0, DETAIL_LINE_CHARS)
// A long path keeps its end, where the file name and line number are.
const clippedLocation = (place: string): string =>
  `at ${place.slice(-(DETAIL_LINE_CHARS - 'at '.length))}`

// The failed assertion and the last lines of the block, for output in a shape without a code frame.
function assertionAndTail(body: readonly string[]): string[] {
  const lines = body.map(clipped)
  const assertion = lines.find((line) => ASSERTION.test(line))
  const tail = lines.slice(-DETAIL_TAIL_LINES)
  return assertion && !tail.includes(assertion) ? [assertion, ...tail] : tail
}

function failureDetail(lines: readonly string[], name: string): string[] | null {
  const block = failureBlock(lines, name)
  if (block.length === 0) return null
  return codeFrameDetail(block) ?? assertionAndTail(block.map((line) => line.trim()))
}

// Whether any of the tests failureReport lists has no block of its own in the output.
export function failureDetailsMissing(output: string, failed: readonly string[]): boolean {
  const lines = outputLines(output)
  return failed.slice(0, SHOWN_FAILURES).some((name) => failureDetail(lines, name) === null)
}

// The failed tests as a list: each name with its error and the code where it failed, or, in output of
// another shape, its failed assertion and the end of its output. A test whose block is not in the
// kept output, because the output was cut or has no such block, is named alone.
// Without output the names are not tests (a message, or lines of the output), so they are listed as they are.
export function failureReport(output: string | null, failed: readonly string[]): string {
  if (output === null) return failed.map((name) => `- ${name}`).join('\n')
  const lines = outputLines(output)
  const entries = failed.slice(0, SHOWN_FAILURES).map((name) => {
    const detail = failureDetail(lines, name)
    return detail
      ? [`- ${name}`, ...detail.map((line) => `    ${line}`)].join('\n')
      : `- ${name} ${tEnglish('orchestrator.fullRun.detailsNotKept')}`
  })
  if (failed.length > SHOWN_FAILURES)
    entries.push(
      tEnglish('orchestrator.fullRun.moreFailures', { count: failed.length - SHOWN_FAILURES })
    )
  return entries.join('\n')
}

const TEST_FILE = /^\S+\.(?:test|spec)\.[cm]?[jt]sx?$/
const PASSED_TESTS = /^\s*Tests\s.*\b[1-9]\d* passed/m

export const escapedForRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The test file of a vitest "file > suite > test" name, or of jest's name for a failed file; null
// when the name does not start with one.
export function unitTestFile(name: string): string | null {
  const [file] = name.split(' > ')
  return TEST_FILE.test(file) ? file : null
}

// The command that runs one test of a vitest "file > suite > test" name on its own; null when the
// name is not of that shape. The -t filter is a regular expression, so the title is escaped.
export function singleTestCommand(name: string): string[] | null {
  const [file, ...title] = name.split(' > ')
  if (!TEST_FILE.test(file) || title.length === 0) return null
  return ['npm', 'run', 'test', '--', file, '-t', `^${escapedForRegExp(title.join(' '))}$`]
}

// The vitest failures of a unit test run to run again, one by one; empty unless every failure is a
// named vitest test, as a failure that cannot be run alone leaves nothing to tell flaky from broken.
export function rerunnableFailures(outputTail: string): string[] {
  const names = namedFailures(outputLines(outputTail))
  return names.every((name) => singleTestCommand(name)) ? names : []
}

// A re-run that ran no test, because the filter matched nothing, is not a pass.
export function rerunPassed(run: { passed: boolean; output: string }): boolean {
  return run.passed && PASSED_TESTS.test(outputLines(run.output).join('\n'))
}

const E2E_NAME =
  /^(?:\[[^\]]+\] › )?(.+\.(?:test|spec)\.[cm]?[jt]sx?):([1-9]\d*):[1-9]\d* › (\S.*)$/
const E2E_FAILURE = /^\s*[1-9]\d* (?:failed|interrupted|errors?\b)/m

// The spec file, line and titles of a playwright "[project] › file:line:col › describe › title"
// name; null when the name is not of that shape.
export function e2eTestOf(name: string): { file: string; line: string; titles: string[] } | null {
  const match = E2E_NAME.exec(name)
  return match ? { file: match[1], line: match[2], titles: match[3].split(' › ') } : null
}

export function singleE2eCommand(script: string, name: string): string[] | null {
  const test = e2eTestOf(name)
  return test ? ['npm', 'run', script, '--', `${escapedForRegExp(test.file)}:${test.line}`] : null
}

// The closing list excludes tests that passed on retry; numbered diagnostics include them.
export function rerunnableE2eFailures(outputTail: string): string[] {
  const lines = outputLines(outputTail)
  if (
    lines.some(
      (line) => /^\s*FAIL\s/.test(line) || /^\s*[1-9]\d* (?:interrupted|errors?\b)/.test(line)
    )
  )
    return []
  const summary = lines.findIndex((line) => /^\s*\d+ failed\s*$/.test(line))
  const names: string[] = []
  if (summary >= 0) {
    const count = Number(lines[summary].trim().split(' ')[0])
    for (const line of lines.slice(summary + 1)) {
      if (!line.trim()) continue
      const name = line.trim().replace(/\s+─+$/, '')
      if (!E2E_NAME.test(name)) break
      names.push(name)
    }
    if (names.length !== count) return []
  } else {
    // Without the summary, a missing numbered diagnostic cannot safely be recovered.
    if (lines.some((line) => /^\s*\d+ flaky\s*$/.test(line))) return []
    for (const line of lines) {
      const match = /^\s*(\d+)\)\s+(.*?)\s*$/.exec(line)
      if (!match) continue
      if (Number(match[1]) !== names.length + 1) return []
      names.push(match[2].replace(/\s+─+$/, ''))
    }
  }
  return names.every((name) => E2E_NAME.test(name)) ? [...new Set(names)] : []
}

export function e2eRerunPassed(run: { passed: boolean; output: string }): boolean {
  const output = outputLines(run.output).join('\n')
  return run.passed && /^\s*[1-9]\d* passed\b/m.test(output) && !E2E_FAILURE.test(output)
}
