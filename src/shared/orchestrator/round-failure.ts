import { tEnglish } from '../../renderer/src/strings/t'
import { bashWord } from '../bash-word'
import {
  failureDetailsMissing,
  failureReport,
  namedFailedTests,
  singleTestCommand
} from './full-run'
import { OUTPUT_TAIL } from './output-tail'
import type { RoundFailure } from './state'
import type { TestOutputReading } from './test-output-reader'

const KEPT_FAILURES = 10
const REPORT_CHARS = 20_000

function failedNames(reading: TestOutputReading | null, output: string): string[] {
  return reading?.failedTests.length ? reading.failedTests : namedFailedTests(output)
}

// What a task's failed round found: what its output reader counted and named, or else the names the
// end of its output gives.
export function roundFailure(reading: TestOutputReading | null, outputTail: string): RoundFailure {
  const counts = reading?.counts
  const tests = failedNames(reading, outputTail)
  return {
    failed: Math.max(counts?.failed ?? 0, tests.length),
    total: counts?.total ?? null,
    tests: tests.slice(0, KEPT_FAILURES)
  }
}

// The commands that run each named test on its own; empty when none can be run alone.
function commandsText(names: readonly string[]): string {
  const commands = names.flatMap((name) => {
    const command = singleTestCommand(name)
    return command ? [`- ${command.map(bashWord).join(' ')}`] : []
  })
  return commands.length
    ? `\n\n${tEnglish('orchestrator.agent.testCommands')}\n${commands.join('\n')}`
    : ''
}

// What a builder is told when its task's tests failed: every failing test with its error and the
// command to run it, or, when the output names no test or not every failure, the end of the output.
export function fixTestsPrompt(output: string, reading: TestOutputReading | null): string {
  const tail = output.slice(-OUTPUT_TAIL)
  const names = failedNames(reading, output)
  if (names.length === 0) return tEnglish('orchestrator.agent.fixTests', { output: tail })
  const full = failureReport(output, names)
  const report = full.slice(0, REPORT_CHARS)
  const unclear =
    (reading?.counts?.failed ?? 0) > names.length ||
    report.length < full.length ||
    failureDetailsMissing(output, names)
  return tEnglish('orchestrator.agent.fixNamedTests', {
    report: unclear
      ? `${report}\n\n${tEnglish('orchestrator.agent.outputEnd', { output: tail })}`
      : report,
    commands: commandsText(names.slice(0, KEPT_FAILURES))
  })
}

// What a builder is told to try once more: the tests the last round failed, when it named any.
export function tryAgainPrompt(failure: RoundFailure | undefined): string {
  if (!failure?.tests.length) return tEnglish('orchestrator.agent.tryAgain')
  return tEnglish('orchestrator.agent.tryAgainNamed', {
    tests: failure.tests.map((name) => `- ${name}`).join('\n'),
    commands: commandsText(failure.tests)
  })
}
