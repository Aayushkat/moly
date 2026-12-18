import { namedFailedTests } from './full-run'
import type { RoundFailure } from './state'
import type { TestOutputReading } from './test-output-reader'

const KEPT_FAILURES = 10

// What a task's failed round found: what its output reader counted and named, or else the names the
// end of its output gives.
export function roundFailure(reading: TestOutputReading | null, outputTail: string): RoundFailure {
  const counts = reading?.counts
  const tests = reading?.failedTests.length ? reading.failedTests : namedFailedTests(outputTail)
  return {
    failed: Math.max(counts?.failed ?? 0, tests.length),
    total: counts?.total ?? null,
    tests: tests.slice(0, KEPT_FAILURES)
  }
}
