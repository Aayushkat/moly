import { readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import {
  testOutputReader,
  type TestOutputReading
} from '../../src/shared/orchestrator/test-output-reader'

const FIXTURES = 'tests/fixtures/test-output'
const fixture = (name: string): Promise<string> => readFile(`${FIXTURES}/${name}.txt`, 'utf8')

function readAll(output: string): TestOutputReading {
  const reader = testOutputReader()
  reader.push(output)
  reader.end()
  return reader.reading()
}

// The reading once the output has streamed up to and including the first line holding marker.
function readUpTo(output: string, marker: string): TestOutputReading {
  const end = output.indexOf('\n', output.indexOf(marker))
  expect(output.indexOf(marker)).toBeGreaterThanOrEqual(0)
  const reader = testOutputReader()
  reader.push(output.slice(0, end + 1))
  return reader.reading()
}

const BOARD_NUMBER = 'tests/board.test.ts > board > reads a number'
const MERGE_CONFLICT = 'tests/merge.test.ts > merge > conflicts > stops on a conflict'
const PW_ORDER = '[development] › e2e/board.spec.ts:2:1 › lists the columns in order'
const PW_RENAME = '[development] › e2e/tasks.spec.ts:5:3 › tasks › renames a task'
const PW_REMOVE = '[development] › e2e/tasks.spec.ts:4:3 › tasks › removes a task'

describe('the vitest reader', () => {
  it('counts from the per-file lines and names a failed test once its file ends', async () => {
    const output = await fixture('vitest-default-failing')
    expect(readUpTo(output, 'tests/queue.test.ts')).toEqual({
      tool: 'vitest',
      counts: { passed: 4, failed: 1, total: null },
      failedTests: [BOARD_NUMBER]
    })
    expect(readAll(output)).toEqual({
      tool: 'vitest',
      counts: { passed: 7, failed: 2, total: 9 },
      failedTests: [BOARD_NUMBER, MERGE_CONFLICT]
    })
  })

  it('does not count a slow test listed under a passing file again', async () => {
    expect(readAll(await fixture('vitest-default-passing')).counts).toEqual({
      passed: 9,
      failed: 0,
      total: 9
    })
  })

  it('cannot count a reporter that lists only failing files until its summary', async () => {
    const output = await fixture('vitest-agent-failing')
    expect(readUpTo(output, 'stops on a conflict')).toEqual({
      tool: 'vitest',
      counts: null,
      failedTests: [BOARD_NUMBER, MERGE_CONFLICT]
    })
    expect(readAll(output).counts).toEqual({ passed: 7, failed: 2, total: 9 })
  })

  it('counts each test of the verbose reporter as it ends', async () => {
    const output = await fixture('vitest-verbose-failing')
    expect(readUpTo(output, '> names the file')).toEqual({
      tool: 'vitest',
      counts: { passed: 3, failed: 1, total: null },
      failedTests: [MERGE_CONFLICT]
    })
  })
  it("leaves a project's name out of the counts and names, and names a file that failed to load", async () => {
    const output = await fixture('vitest-projects-failing')
    expect(readUpTo(output, '× stops on a conflict')).toEqual({
      tool: 'vitest',
      counts: { passed: 3, failed: 1, total: null },
      failedTests: [MERGE_CONFLICT]
    })
    expect(readAll(output)).toEqual({
      tool: 'vitest',
      counts: { passed: 8, failed: 1, total: 9 },
      failedTests: [MERGE_CONFLICT, 'tests/broken.test.ts']
    })
    expect(readUpTo(await fixture('vitest-projects-verbose-failing'), '> names the file')).toEqual({
      tool: 'vitest',
      counts: { passed: 1, failed: 1, total: null },
      failedTests: [MERGE_CONFLICT]
    })
  })

  it('reads on past a line in the tree indented unlike a level', () => {
    const reader = testOutputReader()
    reader.push(
      [
        ' RUN  v5.1.0 /tmp/sample',
        ' ❯ tests/a.test.ts (2 tests | 1 failed) 3ms',
        '   ❯ board (2)',
        '    ✓ log line (3)',
        '     × keeps the order 1ms',
        ''
      ].join('\n')
    )
    expect(reader.reading().failedTests).toEqual(['tests/a.test.ts > board > keeps the order'])
  })
})

describe('the jest reader', () => {
  it('names failures per file but counts the default reporter only from its summary', async () => {
    const output = await fixture('jest-default-failing')
    expect(readUpTo(output, '● merge')).toEqual({
      tool: 'jest',
      counts: null,
      failedTests: ['tests/merge.test.js › merge › conflicts › stops on a conflict']
    })
    expect(readAll(output)).toEqual({
      tool: 'jest',
      counts: { passed: 4, failed: 2, total: 6 },
      failedTests: [
        'tests/merge.test.js › merge › conflicts › stops on a conflict',
        'tests/board.test.js › board › counts the columns'
      ]
    })
  })

  it('counts each test of the verbose reporter', async () => {
    const output = await fixture('jest-verbose-failing')
    expect(readUpTo(output, '○ skipped drags a card').counts).toEqual({
      passed: 2,
      failed: 2,
      total: null
    })
    expect(readAll(await fixture('jest-one-file-passing')).counts).toEqual({
      passed: 2,
      failed: 0,
      total: 2
    })
  })
})

describe('the playwright reader', () => {
  it('counts the list reporter against the total it names, less the skipped tests', async () => {
    const output = await fixture('playwright-list-failing')
    expect(readUpTo(output, 'Running 6 tests')).toEqual({
      tool: 'playwright',
      counts: { passed: 0, failed: 0, total: 6 },
      failedTests: []
    })
    expect(readUpTo(output, '-  5')).toEqual({
      tool: 'playwright',
      counts: { passed: 2, failed: 1, total: 5 },
      failedTests: [PW_ORDER]
    })
    expect(readAll(output)).toEqual({
      tool: 'playwright',
      counts: { passed: 3, failed: 2, total: 5 },
      failedTests: [PW_ORDER, PW_RENAME]
    })
  })

  it('counts a retried test once, by its last attempt', async () => {
    const output = await fixture('playwright-list-retries')
    expect(readUpTo(output, '✘  3')).toEqual({
      tool: 'playwright',
      counts: { passed: 1, failed: 2, total: 6 },
      failedTests: [PW_ORDER, PW_REMOVE]
    })
    expect(readUpTo(output, '✓  5').failedTests).toEqual([PW_ORDER])
    expect(readAll(output)).toEqual({
      tool: 'playwright',
      counts: { passed: 3, failed: 2, total: 5 },
      failedTests: [PW_ORDER, PW_RENAME]
    })
  })

  it("names the line reporter's failures as they come but counts it only from its summary", async () => {
    const output = await fixture('playwright-line-failing')
    expect(readUpTo(output, '1) [development]')).toEqual({
      tool: 'playwright',
      counts: null,
      failedTests: [PW_ORDER]
    })
    expect(readAll(output).counts).toEqual({ passed: 3, failed: 2, total: 5 })
  })

  it("drops a test the line reporter's summary calls flaky from the failures", async () => {
    const output = await fixture('playwright-line-retries')
    expect(readUpTo(output, '3) [development]').failedTests).toEqual([
      PW_ORDER,
      PW_REMOVE,
      PW_RENAME
    ])
    expect(readAll(output)).toEqual({
      tool: 'playwright',
      counts: { passed: 3, failed: 2, total: 5 },
      failedTests: [PW_ORDER, PW_RENAME]
    })
  })

  it('cannot count the dot reporter until its summary', async () => {
    const output = await fixture('playwright-dot-failing')
    expect(readUpTo(output, '2) [development]')).toEqual({
      tool: 'playwright',
      counts: null,
      failedTests: [PW_ORDER, PW_RENAME]
    })
    expect(readAll(output).counts).toEqual({ passed: 3, failed: 2, total: 5 })
  })
})

describe('the go test reader', () => {
  it('counts every test and subtest of a verbose run, with no total', async () => {
    const output = await fixture('go-verbose-failing')
    expect(readUpTo(output, '--- PASS: TestKeepsOrder')).toEqual({
      tool: 'go',
      counts: { passed: 1, failed: 1, total: null },
      failedTests: ['TestCountsColumns']
    })
    expect(readAll(output)).toEqual({
      tool: 'go',
      counts: { passed: 4, failed: 3, total: null },
      failedTests: ['TestCountsColumns', 'TestParse', 'TestParse/empty']
    })
  })

  it('names failures but cannot count a run without -v, which hides passing tests', async () => {
    expect(readAll(await fixture('go-failing'))).toEqual({
      tool: 'go',
      counts: null,
      failedTests: ['TestCountsColumns', 'TestParse', 'TestParse/empty']
    })
  })
})

describe('the pytest reader', () => {
  it('counts the progress characters after each file against the collected total', async () => {
    const output = await fixture('pytest-failing')
    expect(readUpTo(output, 'tests/test_board.py F.s.F')).toEqual({
      tool: 'pytest',
      counts: { passed: 2, failed: 2, total: 6 },
      failedTests: []
    })
    expect(readAll(output)).toEqual({
      tool: 'pytest',
      counts: { passed: 4, failed: 2, total: 6 },
      failedTests: [
        'tests/test_board.py::test_counts_columns',
        'tests/test_board.py::test_parses[a b]'
      ]
    })
  })

  it('names a failed test of a verbose run as it fails', async () => {
    const output = await fixture('pytest-verbose-failing')
    expect(readUpTo(output, 'test_parses[1] PASSED')).toEqual({
      tool: 'pytest',
      counts: { passed: 2, failed: 1, total: 6 },
      failedTests: ['tests/test_board.py::test_counts_columns']
    })
  })
  it('keeps " - " inside a parametrised test\'s id', () => {
    const output = [
      '============================= test session starts ==============================',
      'collected 1 item',
      '',
      't.py F                                                                   [100%]',
      '=========================== short test summary info ============================',
      'FAILED t.py::test_x[a - b] - assert 1',
      '============================== 1 failed in 0.01s ==============================='
    ].join('\n')
    expect(readAll(output).failedTests).toEqual(['t.py::test_x[a - b]'])
  })
})

describe('reading streamed output', () => {
  it.each(readdirSync(FIXTURES))('reads %s the same chunk by chunk as whole', async (name) => {
    const output = await readFile(`${FIXTURES}/${name}`, 'utf8')
    const reader = testOutputReader()
    for (let at = 0; at < output.length; at += 7) reader.push(output.slice(at, at + 7))
    reader.end()
    expect(reader.reading()).toEqual(readAll(output))
  })

  it('reads a line only once it ends, and the last one when the output ends', () => {
    const reader = testOutputReader()
    reader.push('Running 2 tests using 1 worker\r\n  ✓  1 [p] › a.spec.ts:1:1 › opens (1')
    expect(reader.reading().counts).toEqual({ passed: 0, failed: 0, total: 2 })
    reader.push('ms)\r\n  ✘  2 [p] › a.spec.ts:2:1 › closes (2ms)')
    expect(reader.reading().counts).toEqual({ passed: 1, failed: 0, total: 2 })
    reader.end()
    expect(reader.reading()).toEqual({
      tool: 'playwright',
      counts: { passed: 1, failed: 1, total: 2 },
      failedTests: ['[p] › a.spec.ts:2:1 › closes']
    })
  })

  it('cannot read output of a tool it does not know', () => {
    expect(
      readAll('> lint\n> eslint .\n\n✖ 3 problems (3 errors, 0 warnings)\n12 passed\n')
    ).toEqual({ tool: null, counts: null, failedTests: [] })
  })

  it('finds the tool after the output of a build that ran before it', async () => {
    const output = await fixture('playwright-list-failing')
    expect(
      readAll(`vite v7.0.0 building for production...\n✓ 42 modules transformed.\n${output}`).counts
    ).toEqual({ passed: 3, failed: 2, total: 5 })
  })

  it('reads each tool of a step that runs one after another', async () => {
    const unit = await fixture('vitest-default-failing')
    const e2e = await fixture('playwright-list-failing')
    expect(readAll(`${unit}\n${e2e}`)).toEqual({
      tool: 'playwright',
      counts: { passed: 10, failed: 4, total: 14 },
      failedTests: [BOARD_NUMBER, MERGE_CONFLICT, PW_ORDER, PW_RENAME]
    })
    expect(readUpTo(`${unit}\n${e2e}`, 'Running 6 tests').counts).toEqual({
      passed: 7,
      failed: 2,
      total: 15
    })
  })

  it('starts a new tally when the same tool runs again', async () => {
    const unit = await fixture('vitest-default-failing')
    expect(readAll(`${unit}\n${unit}`).counts).toEqual({ passed: 14, failed: 4, total: 18 })
  })

  it('cannot read pytest -q, which prints no session header', () => {
    const output =
      '..F.                                                                     [100%]\n1 failed, 3 passed in 0.02s\n'
    expect(readAll(output)).toEqual({ tool: null, counts: null, failedTests: [] })
  })
})
