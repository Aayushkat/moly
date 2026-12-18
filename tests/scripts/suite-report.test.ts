import { describe, expect, it } from 'vitest'
import { homePattern, summarise, type HostFacts } from '../../scripts/suite-report.mjs'

const HOST = { home: 'C:\\Users\\Dev', platform: 'windows' } as const

const FACTS: HostFacts = {
  commit: '0123abcd',
  date: '2026-12-01T10:00:00.000Z',
  os: 'Windows 11 Pro (10.0.26100)',
  arch: 'x64',
  node: 'v24.0.0',
  git: 'git version 2.50.0.windows.1',
  locale: 'uk-UA'
}

// Written from the documented Jest-compatible shape Vitest's json reporter writes, not recorded from a run.
const VITEST_REPORT = {
  numTotalTests: 4,
  numPassedTests: 2,
  numFailedTests: 1,
  numPendingTests: 1,
  numTodoTests: 0,
  startTime: 1_000,
  success: false,
  testResults: [
    {
      name: 'C:\\m\\src\\tests\\a.test.ts',
      status: 'failed',
      startTime: 1_000,
      endTime: 3_500,
      message: '',
      assertionResults: [
        { fullName: 'a passes', status: 'passed', failureMessages: [] },
        {
          fullName: 'a reads CRLF',
          status: 'failed',
          failureMessages: [
            '\u001b[31mAssertionError\u001b[39m: expected 1 to be 2\n    at a.test.ts:3'
          ]
        }
      ]
    },
    {
      name: 'C:\\m\\src\\tests\\b.test.ts',
      status: 'failed',
      startTime: 1_000,
      endTime: 2_000,
      message: 'Cannot find module c:/users/dev/AppData/Local/Temp/x',
      assertionResults: []
    }
  ]
}

// Written from the documented shape of Playwright's JSON reporter, not recorded from a run.
const PLAYWRIGHT_REPORT = {
  config: {},
  errors: [],
  stats: {
    startTime: '2026-12-01T10:00:00.000Z',
    duration: 61_250,
    expected: 5,
    unexpected: 1,
    flaky: 1,
    skipped: 2
  },
  suites: [
    {
      title: 'smoke.spec.ts',
      file: 'smoke.spec.ts',
      specs: [],
      suites: [
        {
          title: 'chat',
          file: 'smoke.spec.ts',
          specs: [
            {
              title: 'sends a prompt',
              file: 'smoke.spec.ts',
              tests: [
                {
                  status: 'unexpected',
                  results: [
                    { status: 'failed', errors: [{ message: 'first try' }] },
                    { status: 'failed', errors: [{ message: 'Timed out 5000ms\nline 2' }] }
                  ]
                }
              ]
            }
          ]
        }
      ]
    }
  ]
}

describe('summarise', () => {
  it('names the host, the totals and each failed Vitest test or file with its error, home as ~', () => {
    const text = summarise(
      'unit',
      FACTS,
      VITEST_REPORT,
      { exitCode: 1, failedStep: 'vitest' },
      HOST
    )
    expect(text).toContain('Suite: unit\nCommit: 0123abcd\n')
    expect(text).toContain('OS: Windows 11 Pro (10.0.26100)\n')
    expect(text).toContain('Exit code: 1\nStopped at: vitest\n')
    expect(text).toContain('Passed: 2\nFailed: 2\nSkipped: 1\nDuration: 2.5 s\n')
    expect(text).toContain(
      'C:\\m\\src\\tests\\a.test.ts › a reads CRLF\n    AssertionError: expected 1 to be 2\n'
    )
    expect(text).toContain(
      'C:\\m\\src\\tests\\b.test.ts › (file)\n    Cannot find module ~/AppData/Local/Temp/x\n'
    )
    expect(text).not.toContain('a passes')
  })

  it('counts a flaky Playwright test as passed and quotes the last try of a failed one', () => {
    const text = summarise(
      'e2e',
      FACTS,
      PLAYWRIGHT_REPORT,
      {
        exitCode: 1,
        failedStep: 'playwright'
      },
      HOST
    )
    expect(text).toContain('Passed: 6\nFailed: 1\nSkipped: 2\nDuration: 61.3 s\n')
    expect(text).toContain(
      'smoke.spec.ts › chat › sends a prompt\n    Timed out 5000ms\n    line 2\n'
    )
    expect(text).not.toContain('first try')
  })

  it('keeps the first 30 lines of an error', () => {
    const report = structuredClone(VITEST_REPORT)
    const lines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`)
    report.testResults[0].assertionResults[1].failureMessages = [lines.join('\n')]
    const text = summarise('unit', FACTS, report, { exitCode: 1, failedStep: 'vitest' }, HOST)
    expect(text).toContain('    line 30\n')
    expect(text).not.toContain('line 31')
  })

  it('says when a run stopped before any report', () => {
    const text = summarise('e2e', FACTS, null, { exitCode: 2, failedStep: 'typecheck node' }, HOST)
    expect(text).toContain(
      'Stopped at: typecheck node\nTotals: not recorded, no JSON report was written\n'
    )
  })
})

describe('homePattern', () => {
  it.each([
    {
      platform: 'windows',
      home: 'C:\\Users\\Dev',
      text: 'at C:\\Users\\Dev\\a.ts:1',
      masked: 'at ~\\a.ts:1'
    },
    { platform: 'windows', home: 'C:\\Users\\Dev', text: '"c:/users/dev"', masked: '"~"' },
    {
      platform: 'windows',
      home: 'C:\\Users\\Dev',
      text: 'C:\\Users\\Dev2\\x',
      masked: 'C:\\Users\\Dev2\\x'
    },
    {
      platform: 'mac',
      home: '/Users/dev',
      text: '/Users/dev/x and /Users/dev2/x',
      masked: '~/x and /Users/dev2/x'
    },
    { platform: 'mac', home: '/Users/dev', text: '/Users/Dev/x', masked: '/Users/Dev/x' },
    {
      platform: 'mac',
      home: '/Users/dev',
      text: 'in /Users/dev, cwd=/Users/dev; </Users/dev>.',
      masked: 'in ~, cwd=~; <~>.'
    },
    {
      platform: 'windows',
      home: 'C:\\Users\\Олена',
      text: 'C:\\Users\\Олена. C:\\Users\\Оленаа',
      masked: '~. C:\\Users\\Оленаа'
    }
  ] as const)(
    'masks $home in "$text" on $platform as a whole path segment',
    ({ platform, home, text, masked }) => {
      expect(text.replace(homePattern(home, platform), '~')).toBe(masked)
    }
  )
})
