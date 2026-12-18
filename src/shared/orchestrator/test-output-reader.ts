import { PLAYWRIGHT_FAIL, VITEST_CROSS, VITEST_FAIL, plainLine } from './test-output-lines'

export type TestTool = 'vitest' | 'jest' | 'playwright' | 'go' | 'pytest'

// Tests passed and failed so far; total is null while the tool has not named it.
export interface TestCounts {
  passed: number
  failed: number
  total: number | null
}

export interface TestOutputReading {
  // null while the output has not shown which tool it comes from; the latest one when a step runs
  // more than one.
  tool: TestTool | null
  // null when the output does not tell how many tests passed: a tool it cannot read, or a reporter
  // that lists only failures before its summary.
  counts: TestCounts | null
  // In the order they failed.
  failedTests: string[]
}

export interface TestOutputReader {
  // A line is read once it ends, so one split across chunks counts once.
  push(chunk: string): void
  // Reads a last line the output left without a newline.
  end(): void
  reading(): TestOutputReading
}

interface Tally {
  passed: number
  failed: number
  // Tests skipped so far, which never pass or fail, so they leave the total.
  skipped: number
  announcedTotal: number | null
  // The output lists every result as it comes, so the counts so far are true.
  countable: boolean
  // A tool's closing summary overrides what was counted along the way.
  summary: { passed: number; failed: number } | null
  failures: Set<string>
}

type LineReader = (line: string, tally: Tally) => void

// "2 failed | 7 passed | 1 skipped" or "2 failed, 4 passed, 1 skipped": the number of each word.
function wordCounts(text: string): (word: string) => number {
  const counts = new Map(
    text.split(/\s*[|,]\s*/).flatMap((part) => {
      const match = /^(\d+) (\w+)/.exec(part.trim())
      return match ? [[match[2], Number(match[1])] as const] : []
    })
  )
  return (word) => counts.get(word) ?? 0
}

function summaryOf(text: string): Tally['summary'] {
  const count = wordCounts(text)
  return { passed: count('passed'), failed: count('failed') }
}

// A vitest project's name, as in " ✓ |unit| tests/a.test.ts", stays out of a test's name.
const VITEST_PROJECT = /^\|[^|]+\| /
const VITEST_FILE = /^ \S (?:\|[^|]+\| )?(\S+) \((\d+) tests?((?: \| \d+ \w+)*)\)/
const VITEST_TEST = /^ ([✓×↓]) (?:\|[^|]+\| )?(\S+ > .+?)(?: \d+ms)?$/
const VITEST_SUITE = /^ (?: {2})+[❯✓↓] (.+) \(\d+\)$/
// A file that failed to load repeats its path: "FAIL  tests/a.test.ts [ tests/a.test.ts ]".
const VITEST_LOAD_FAILURE = / \[ \S+ \]$/
const VITEST_SUMMARY = /^\s*Tests\s+(.+?)\s+\(\d+\)$/

// The default reporter prints a line with counts per file and, under a failing file, the tree of
// its suites down to each failed test; the verbose one prints a line per test.
function vitestReader(): LineReader {
  let file = ''
  const suites: string[] = []
  return (line, tally) => {
    const fileLine = VITEST_FILE.exec(line)
    if (fileLine) {
      const count = wordCounts(fileLine[3])
      const failed = count('failed')
      const skipped = count('skipped') + count('todo')
      tally.passed += Number(fileLine[2]) - failed - skipped
      tally.failed += failed
      tally.skipped += skipped
      // The reporter vitest picks for an AI agent lists only failing files, so the counts hold
      // only once a file without failures shows.
      if (failed === 0) tally.countable = true
      file = fileLine[1]
      suites.length = 0
      return
    }
    const test = VITEST_TEST.exec(line)
    if (test) {
      tally.countable = true
      if (test[1] === '✓') tally.passed++
      else if (test[1] === '↓') tally.skipped++
      else {
        tally.failed++
        tally.failures.add(test[2])
      }
      return
    }
    const suite = VITEST_SUITE.exec(line)
    if (suite) {
      suites.length = depth(line) - 1
      suites.push(suite[1])
      return
    }
    const cross = VITEST_CROSS.exec(line)
    if (cross && file) {
      tally.failures.add([file, ...suites.slice(0, depth(line) - 1), cross[1]].join(' > '))
      return
    }
    const failed = VITEST_FAIL.exec(line)
    if (failed) {
      tally.failures.add(failed[1].replace(VITEST_PROJECT, '').replace(VITEST_LOAD_FAILURE, ''))
      return
    }
    const summary = VITEST_SUMMARY.exec(line)
    if (summary) tally.summary = summaryOf(summary[1])
  }
}

// The tree under a vitest file indents each level by two spaces after one; a suite is read only on
// a level, so a line indented otherwise, such as a test's own output, leaves the tree as it is.
const depth = (line: string): number =>
  Math.max(1, Math.floor((line.length - line.trimStart().length - 1) / 2))

const JEST_FILE = /^(?:PASS|FAIL)\s+(\S+)/
const JEST_TEST = /^\s+([✓✕○]) /
const JEST_FAILURE = /^ {2}● (.+)$/
const JEST_SUMMARY = /^Tests:\s+(.+)$/

// Only the verbose reporter lists each test; the default one names a file and its failures.
function jestReader(): LineReader {
  let file = ''
  return (line, tally) => {
    const fileLine = JEST_FILE.exec(line)
    if (fileLine) {
      file = fileLine[1]
      return
    }
    const test = JEST_TEST.exec(line)
    if (test) {
      tally.countable = true
      if (test[1] === '✓') tally.passed++
      else if (test[1] === '✕') tally.failed++
      else tally.skipped++
      return
    }
    const failure = JEST_FAILURE.exec(line)
    if (failure) {
      const title = failure[1].trim()
      tally.failures.add(title === 'Test suite failed to run' ? file : `${file} › ${title}`)
      return
    }
    const summary = JEST_SUMMARY.exec(line)
    if (summary) tally.summary = summaryOf(summary[1])
  }
}

const PLAYWRIGHT_RUNNING = /^Running (\d+) tests? using \d+ workers?/
const PLAYWRIGHT_LIST = /^\s+([✓✘-])\s+\d+ (\S.*? › .+?)(?: \(retry #\d+\))?(?: \([\d.]+m?s\))?$/
const PLAYWRIGHT_LINE = /^\[\d+\/\d+\]( \(retries\))? /
const PLAYWRIGHT_DOTS = /^[·×F±°T]+$/
const PLAYWRIGHT_SUMMARY = /^ {2}(\d+) (failed|flaky|passed|skipped|interrupted|did not run)\b/
const PLAYWRIGHT_SUMMARY_NAME = /^ {4}(\S.*? › .+?)(?:\s+─+)?\s*$/

// The list reporter prints each attempt as it ends; the last attempt of a test is its result. The
// line reporter prints a test as it starts, skipped ones too, and the dot reporter a character per
// result in lines of 80, so both are counted from their summary; their numbered failures name the
// tests as they fail, a flaky one too until the summary lists it.
function playwrightReader(): LineReader {
  let reporter: 'list' | 'other' | null = null
  let section = ''
  const results = new Map<string, string>()
  const summary = new Map<string, number>()
  const recount = (tally: Tally): void => {
    const count = new Map<string, number>()
    for (const outcome of results.values()) count.set(outcome, (count.get(outcome) ?? 0) + 1)
    tally.passed = count.get('✓') ?? 0
    tally.failed = count.get('✘') ?? 0
    tally.skipped = count.get('-') ?? 0
  }
  return (line, tally) => {
    const running = PLAYWRIGHT_RUNNING.exec(line)
    if (running) {
      tally.announcedTotal = Number(running[1])
      tally.countable = true
      return
    }
    const listed = reporter !== 'other' && PLAYWRIGHT_LIST.exec(line)
    if (listed) {
      reporter = 'list'
      const [, outcome, name] = listed
      results.set(name, outcome)
      if (outcome === '✘') tally.failures.add(name)
      else tally.failures.delete(name)
      recount(tally)
      return
    }
    if (reporter === null && (PLAYWRIGHT_LINE.test(line) || PLAYWRIGHT_DOTS.test(line.trim()))) {
      reporter = 'other'
      tally.countable = false
      return
    }
    const failure = reporter !== 'list' && PLAYWRIGHT_FAIL.exec(line)
    if (failure) {
      tally.failures.add(failure[1].trim())
      return
    }
    const summaryLine = PLAYWRIGHT_SUMMARY.exec(line)
    if (summaryLine) {
      section = summaryLine[2]
      summary.set(section, Number(summaryLine[1]))
      const count = (word: string): number => summary.get(word) ?? 0
      tally.summary = {
        passed: count('passed') + count('flaky'),
        failed: count('failed') + count('interrupted')
      }
      return
    }
    const summaryName = PLAYWRIGHT_SUMMARY_NAME.exec(line)
    if (summaryName && section === 'failed') tally.failures.add(summaryName[1])
    if (summaryName && section === 'flaky') tally.failures.delete(summaryName[1])
  }
}

const GO_RUN = /^=== RUN\s/
const GO_RESULT = /^\s*--- (PASS|FAIL|SKIP): (\S+) \(/

// Without -v, go test prints only the tests that fail.
function goReader(): LineReader {
  return (line, tally) => {
    if (GO_RUN.test(line)) {
      tally.countable = true
      return
    }
    const result = GO_RESULT.exec(line)
    if (!result) return
    if (result[1] === 'PASS') tally.passed++
    else if (result[1] === 'SKIP') tally.skipped++
    else {
      tally.failed++
      tally.failures.add(result[2])
    }
  }
}

const PYTEST_COLLECTED = /\bcollected (\d+) items?(?: \/ \d+ deselected)?(?: \/ (\d+) selected)?/
const PYTEST_SECTION = /^[=_]{3,}/
const PYTEST_PROGRESS = /^(?:\S+ )?([.FEsxX]+)\s*(?:\[\s*\d+%\])?$/
const PYTEST_VERBOSE = /^(\S+::.+?) (PASSED|FAILED|ERROR|SKIPPED|XFAIL|XPASS)\b/
// A parametrised id may hold " - " inside its brackets: "FAILED t.py::test_x[a - b] - assert 1".
const PYTEST_FAILED = /^(?:FAILED|ERROR) (\S+?(?:\[.*?\])?)(?: - .*)?$/
const PYTEST_SUMMARY = /^=+ (.+?) in [\d.]+s\b.*=+$/
const PYTEST_OUTCOMES: Readonly<Record<string, 'passed' | 'failed' | 'skipped'>> = {
  '.': 'passed',
  X: 'passed',
  F: 'failed',
  E: 'failed',
  s: 'skipped',
  x: 'skipped',
  PASSED: 'passed',
  XPASS: 'passed',
  FAILED: 'failed',
  ERROR: 'failed',
  SKIPPED: 'skipped',
  XFAIL: 'skipped'
}

// Results come between "collected N items" and the first section after it, as a character per test
// after each file, or with -v a line per test.
function pytestReader(): LineReader {
  let collecting = false
  return (line, tally) => {
    const collected = PYTEST_COLLECTED.exec(line)
    if (collected) {
      tally.announcedTotal = Number(collected[2] ?? collected[1])
      tally.countable = true
      collecting = true
      return
    }
    if (collecting && PYTEST_SECTION.test(line)) collecting = false
    const verbose = collecting && PYTEST_VERBOSE.exec(line)
    const progress = collecting && !verbose && PYTEST_PROGRESS.exec(line)
    const outcomes = verbose ? [verbose[2]] : progress ? [...progress[1]] : []
    for (const outcome of outcomes) tally[PYTEST_OUTCOMES[outcome]]++
    if (verbose && PYTEST_OUTCOMES[verbose[2]] === 'failed') tally.failures.add(verbose[1])
    if (outcomes.length > 0) return
    const failed = PYTEST_FAILED.exec(line)
    if (failed) {
      tally.failures.add(failed[1])
      return
    }
    const summary = PYTEST_SUMMARY.exec(line)
    if (summary) {
      const count = wordCounts(summary[1])
      tally.summary = {
        passed: count('passed') + count('xpassed'),
        failed: count('failed') + count('error') + count('errors')
      }
    }
  }
}

const READERS: Readonly<Record<TestTool, () => LineReader>> = {
  vitest: vitestReader,
  jest: jestReader,
  playwright: playwrightReader,
  go: goReader,
  pytest: pytestReader
}

type ToolShape = readonly [TestTool, RegExp]

// The first line these tools print; each one starts a new tally when a step runs more than one
// test command. jest and go print no such line, so after another tool they are not told apart.
const BANNERS: readonly ToolShape[] = [
  ['vitest', /^\s*RUN\s+v\d+\.\d+\.\d+/],
  ['playwright', PLAYWRIGHT_RUNNING],
  ['pytest', /^=+ test session starts =+$/]
]

// npm run hides the command, so the tool is told by the shape of a line only it prints. go comes
// before jest, as both start a line with FAIL. Output with none of these lines, such as pytest -q,
// cannot be read; jest with project names before its files is read from its summary alone.
const TOOL_SHAPES: readonly ToolShape[] = [
  ...BANNERS,
  [
    'go',
    /^(?:=== RUN\s|--- (?:PASS|FAIL|SKIP): |(?:ok|FAIL)\s+\S+\s+(?:[\d.]+s|\(cached\))$|\?\s+\S+\s+\[no test files\]$)/
  ],
  ['jest', /^(?:(?:PASS|FAIL)\s+\S+(?:\s+\([^)]*\))?$|Tests:\s+.*\d+ total$)/]
]

function countsOf(tally: Tally): TestCounts | null {
  const { summary } = tally
  if (summary) return { ...summary, total: summary.passed + summary.failed }
  if (!tally.countable) return null
  const total = tally.announcedTotal === null ? null : tally.announcedTotal - tally.skipped
  return { passed: tally.passed, failed: tally.failed, total }
}

// Counts of the tools a step ran one after another; null when any of them cannot be counted.
function sumOf(counts: readonly (TestCounts | null)[]): TestCounts | null {
  let sum: TestCounts | null = { passed: 0, failed: 0, total: 0 }
  for (const each of counts) {
    if (!each || !sum) return null
    sum = {
      passed: sum.passed + each.passed,
      failed: sum.failed + each.failed,
      total: sum.total === null || each.total === null ? null : sum.total + each.total
    }
  }
  return sum
}

const newTally = (failures: Set<string>): Tally => ({
  passed: 0,
  failed: 0,
  skipped: 0,
  announcedTotal: null,
  countable: false,
  summary: null,
  failures
})

// Reads a test run's output as it streams: which tool runs, how many tests passed and failed, and
// which failed, as soon as the tool says so.
export function testOutputReader(): TestOutputReader {
  let rest = ''
  let tool: TestTool | null = null
  let readLine: LineReader | null = null
  const failures = new Set<string>()
  const earlier: (TestCounts | null)[] = []
  let tally = newTally(failures)
  const start = (next: TestTool): void => {
    if (tool) earlier.push(countsOf(tally))
    tool = next
    tally = newTally(failures)
    readLine = READERS[next]()
  }
  const read = (raw: string): void => {
    // A carriage return redraws the line; what is left after the last one is what it shows.
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    const line = plainLine(text.slice(text.lastIndexOf('\r') + 1))
    const shape = (tool ? BANNERS : TOOL_SHAPES).find(([, pattern]) => pattern.test(line))
    if (shape) start(shape[0])
    readLine?.(line, tally)
  }
  return {
    push(chunk) {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop() ?? ''
      lines.forEach(read)
    },
    end() {
      if (rest) read(rest)
      rest = ''
    },
    reading: () => ({
      tool,
      counts: tool ? sumOf([...earlier, countsOf(tally)]) : null,
      failedTests: [...failures]
    })
  }
}
