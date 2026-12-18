import { describe, expect, it } from 'vitest'
import { testRerun } from '../../src/main/orchestrator/test-rerun'
import { t } from '../../src/renderer/src/strings/t'
import type { FullRunFailure } from '../../src/shared/orchestrator/state'

describe('testRerun', () => {
  const scripts = JSON.stringify({
    scripts: { test: 'vitest run', build: 'vite build', e2e: 'playwright test' }
  })
  const buildingE2e = JSON.stringify({
    scripts: { test: 'vitest run', build: 'vite build', e2e: 'npm run build && playwright test' }
  })
  const fixing = (failure: FullRunFailure, packageJson = scripts): ReturnType<typeof testRerun> =>
    testRerun({ kind: 'full-run', failure }, packageJson)
  const e2eName = '[development] › flows/linear.spec.ts:12:3 › Linear › links a ticket'
  const SPEC = 'flows/linear\\.spec\\.ts'

  it('runs failed unit tests by their files, each once, through the step script', () => {
    expect(
      fixing({
        step: 'test',
        script: 'test',
        tests: ['tests/a.test.ts > suite > one', 'tests/a.test.ts > suite > two', 'tests/b.test.ts']
      })
    ).toEqual({
      kind: 'failed',
      build: null,
      passes: 'exit',
      commands: [['npm', 'run', 'test', '--', 'tests/a.test.ts', 'tests/b.test.ts']]
    })
  })

  it('runs failed e2e specs by file after the build the e2e script does not run', () => {
    expect(fixing({ step: 'e2e', script: 'e2e', tests: [e2eName] })).toMatchObject({
      build: ['npm', 'run', 'build'],
      commands: [['npm', 'run', 'e2e', '--', SPEC]]
    })
    expect(fixing({ step: 'e2e', script: 'e2e', tests: [e2eName] }, buildingE2e)).toMatchObject({
      build: null,
      commands: [['npm', 'run', 'e2e', '--', SPEC]]
    })
  })

  it('reruns the whole step when a failed name has no file or the run named none', () => {
    expect(
      fixing({ step: 'test', script: 'test', tests: ['tests/a.test.ts > x', 'suite > y'] })
        ?.commands
    ).toEqual([['npm', 'run', 'test']])
    expect(fixing({ step: 'test', script: 'test', tests: [] })?.commands).toEqual([
      ['npm', 'run', 'test']
    ])
    expect(
      fixing({ step: 'e2e', script: 'test:e2e', tests: ['Error: boom'] }, buildingE2e)?.commands
    ).toEqual([['npm', 'run', 'test:e2e']])
  })

  it("reruns a failed build or the author's command as it is", () => {
    expect(fixing({ step: 'build', script: 'build' })?.commands).toEqual([['npm', 'run', 'build']])
    expect(fixing({ step: 'command', command: 'make  check' })?.commands).toEqual([
      ['make', 'check']
    ])
  })

  it('runs nothing again for a goal that is not a red run, or a run that failed at its install', () => {
    expect(testRerun({ kind: 'words' }, scripts)).toBeNull()
    expect(testRerun({ kind: 'full-run' }, scripts)).toBeNull()
  })

  it("runs a steady goal's unit test alone 5 times without retries, each needing a passed test", () => {
    expect(
      testRerun({ kind: 'steady-test', test: 'tests/a.test.ts > suite > one' }, scripts)
    ).toEqual({
      kind: 'steady',
      build: null,
      passes: 'unit',
      commands: Array(5).fill([
        'npm',
        'run',
        'test',
        '--',
        'tests/a.test.ts',
        '-t',
        '^suite one$',
        '--retry=0'
      ])
    })
  })

  it("runs a steady goal's e2e test by its whole titles 5 times in a row after one build", () => {
    expect(testRerun({ kind: 'steady-test', test: e2eName }, scripts)).toEqual({
      kind: 'steady',
      build: ['npm', 'run', 'build'],
      passes: 'e2e',
      commands: [
        [
          'npm',
          'run',
          'e2e',
          '--',
          SPEC,
          '-g',
          '(?:^| )Linear links a ticket(?: @\\S+)*$',
          '--repeat-each=5',
          '--workers=1',
          '--retries=0'
        ]
      ]
    })
  })

  it('refuses a steady test that can no longer run on its own', () => {
    const noE2e = JSON.stringify({ scripts: { test: 'vitest run' } })
    for (const [test, packageJson] of [
      [e2eName, noE2e],
      ['suite > one', scripts]
    ])
      expect(() => testRerun({ kind: 'steady-test', test }, packageJson)).toThrow(
        t('orchestrator.steadyTestNotRunnable', { test })
      )
  })

  it('matches only the steady test itself, tagged or not', () => {
    const grep = testRerun({ kind: 'steady-test', test: e2eName }, scripts)?.commands[0][6] ?? ''
    const matches = (title: string): boolean => new RegExp(grep).test(title)
    expect(matches('development flows/linear.spec.ts Linear links a ticket')).toBe(true)
    expect(matches('development flows/linear.spec.ts Linear links a ticket @slow')).toBe(true)
    expect(matches('development flows/linear.spec.ts Linear links a ticket twice')).toBe(false)
  })
})
