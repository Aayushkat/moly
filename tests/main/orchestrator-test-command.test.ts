import { describe, expect, it } from 'vitest'
import {
  detectedTaskTestCommands,
  goTestCommand,
  relatedTestCommand,
  taskTestPlan,
  type TaskTestFacts
} from '../../src/main/orchestrator/test-command'

const pkg = (test: string): string => JSON.stringify({ scripts: { test } })

describe('relatedTestCommand', () => {
  it('runs Vitest on the tests related to the changed source files', () => {
    expect(relatedTestCommand(pkg('vitest run'), ['src/a.ts', 'src/b.tsx'], 4)).toEqual([
      'npm',
      'exec',
      '--',
      'vitest',
      'related',
      '--run',
      '--passWithNoTests',
      'src/a.ts',
      'src/b.tsx',
      '--maxWorkers=4'
    ])
  })

  it('finds the runner however the script starts it', () => {
    expect(relatedTestCommand(pkg('npx vitest'), ['a.ts'], 4)?.[3]).toBe('vitest')
    expect(relatedTestCommand(pkg('node_modules/.bin/vitest'), ['a.ts'], 4)?.[3]).toBe('vitest')
  })

  it("leaves it to the project's own command when the script carries more than the runner", () => {
    expect(relatedTestCommand(pkg('vitest --config vitest.unit.config.ts'), ['a.ts'], 4)).toBeNull()
    expect(relatedTestCommand(pkg('FOO=1 vitest run'), ['a.ts'], 4)).toBeNull()
    expect(relatedTestCommand(pkg('jest --ci'), ['a.ts'], 4)).toBeNull()
  })

  it('runs Jest on the tests related to the changed source files', () => {
    expect(relatedTestCommand(pkg('jest'), ['lib/a.js'], 4)).toEqual([
      'npm',
      'exec',
      '--',
      'jest',
      '--passWithNoTests',
      '--findRelatedTests',
      'lib/a.js',
      '--maxWorkers=4'
    ])
  })

  it("leaves it to the project's own command with another runner, or no readable script", () => {
    expect(relatedTestCommand(pkg('mocha'), ['a.ts'], 4)).toBeNull()
    expect(relatedTestCommand(pkg('vitest-ish'), ['a.ts'], 4)).toBeNull()
    expect(relatedTestCommand('{ not json', ['a.ts'], 4)).toBeNull()
    expect(relatedTestCommand(JSON.stringify({ scripts: {} }), ['a.ts'], 4)).toBeNull()
  })

  it("leaves it to the project's own command when no changed file is a source file", () => {
    expect(relatedTestCommand(pkg('vitest run'), [], 4)).toBeNull()
    expect(relatedTestCommand(pkg('vitest run'), ['README.md', 'package.json'], 4)).toBeNull()
  })

  it('keeps only the source files among the changed ones', () => {
    expect(relatedTestCommand(pkg('vitest run'), ['README.md', 'src/a.mjs'], 4)?.slice(-2)).toEqual(
      ['src/a.mjs', '--maxWorkers=4']
    )
  })
})

describe('goTestCommand', () => {
  const packages = new Set(['', 'cmd/run', 'pkg/a'])

  it('tests the packages of the changed Go files, each once', () => {
    expect(goTestCommand(['pkg/a/x.go', 'pkg/a/x_test.go', 'cmd/run/main.go'], packages)).toEqual([
      'go',
      'test',
      './cmd/run',
      './pkg/a'
    ])
  })

  it('tests the root package for a Go file at the root', () => {
    expect(goTestCommand(['main.go'], packages)).toEqual(['go', 'test', '.'])
  })

  it('tests the package that owns a testdata folder', () => {
    expect(goTestCommand(['pkg/a/testdata/case.json', 'testdata/b/gen.go'], packages)).toEqual([
      'go',
      'test',
      '.',
      './pkg/a'
    ])
  })

  it('names no package for a deleted one or a testdata folder outside Go code', () => {
    expect(goTestCommand(['gone/x.go', 'web/testdata/x.json'], packages)).toBeNull()
  })

  it('has nothing to run when no change belongs to a package', () => {
    expect(goTestCommand(['README.md', 'docs/a.txt'], packages)).toBeNull()
  })
})

describe('taskTestPlan', () => {
  const vitest = JSON.stringify({ scripts: { test: 'vitest run', typecheck: 'tsc --noEmit' } })
  const goPackages = new Set(['pkg/a'])
  const facts = (over: Partial<TaskTestFacts>): TaskTestFacts => ({
    packageJson: vitest,
    changedFiles: ['src/a.ts'],
    goPackages: null,
    testsPerTask: 'own',
    workers: 4,
    customCommand: null,
    ...over
  })

  it("runs the project's typecheck script, when it has one", () => {
    expect(taskTestPlan(facts({})).typecheck).toEqual(['npm', 'run', 'typecheck'])
    expect(taskTestPlan(facts({ packageJson: pkg('vitest run') })).typecheck).toBeNull()
    expect(taskTestPlan(facts({ packageJson: null, goPackages })).typecheck).toBeNull()
  })

  it('runs only the tests related to the changes', () => {
    expect(taskTestPlan(facts({})).tests).toEqual({
      kind: 'related',
      commands: [relatedTestCommand(vitest, ['src/a.ts'], 4)]
    })
  })

  it('runs the packages with changes in a Go project', () => {
    expect(
      taskTestPlan(facts({ packageJson: null, goPackages, changedFiles: ['pkg/a/x.go'] })).tests
    ).toEqual({ kind: 'related', commands: [['go', 'test', './pkg/a']] })
  })

  it('runs both the related JavaScript tests and the changed Go packages', () => {
    expect(
      taskTestPlan(facts({ goPackages, changedFiles: ['src/a.ts', 'pkg/a/x.go'] })).tests
    ).toEqual({
      kind: 'related',
      commands: [relatedTestCommand(vitest, ['src/a.ts'], 4), ['go', 'test', './pkg/a']]
    })
  })

  it.each([
    'package.json',
    'web/package.json',
    'package-lock.json',
    'yarn.lock',
    'pnpm-lock.yaml',
    'bun.lockb',
    'go.mod',
    'go.sum',
    'vitest.config.mts',
    'vite.config.ts',
    'jest.config.js',
    'tsconfig.json',
    'tsconfig.node.json',
    'tests/setup.ts',
    'src/setupTests.ts',
    'vitest.setup.ts',
    'test/global-setup.js'
  ])('runs the whole suite when the task changes %s', (file) => {
    expect(taskTestPlan(facts({ changedFiles: ['src/a.ts', file] })).tests).toEqual({
      kind: 'all',
      commands: [['npm', 'test', '--', '--maxWorkers=4']],
      reason: { kind: 'shared-file', file }
    })
  })

  it('runs only its own tests for a source file that happens to be called setup', () => {
    expect(taskTestPlan(facts({ changedFiles: ['src/main/linear/setup.ts'] })).tests.kind).toBe(
      'related'
    )
  })

  it('runs the whole Go suite when a Go project changes its module', () => {
    expect(
      taskTestPlan(facts({ packageJson: null, goPackages, changedFiles: ['go.mod'] })).tests
    ).toEqual({
      kind: 'all',
      commands: [['go', 'test', './...']],
      reason: { kind: 'shared-file', file: 'go.mod' }
    })
  })

  it('runs the whole suite when the author chose all tests per task', () => {
    expect(taskTestPlan(facts({ testsPerTask: 'all', goPackages })).tests).toEqual({
      kind: 'all',
      commands: [
        ['npm', 'test', '--', '--maxWorkers=4'],
        ['go', 'test', './...']
      ],
      reason: { kind: 'setting' }
    })
  })

  it("runs what it can of the task's own when the whole suite is needed but there is none", () => {
    const custom = { packageJson: '{}', customCommand: 'pytest {files}' }
    expect(taskTestPlan(facts({ ...custom, testsPerTask: 'all' })).tests).toEqual({
      kind: 'related',
      commands: [['pytest', 'src/a.ts']]
    })
    expect(taskTestPlan(facts({ ...custom, changedFiles: ['package.json'] })).tests).toEqual({
      kind: 'related',
      commands: [['pytest', 'package.json']]
    })
  })

  it("puts the changed files in the author's command, alone or inside a word", () => {
    const changedFiles = ['a.py', 'b.py']
    expect(
      taskTestPlan(facts({ customCommand: ' pytest -q {files} ', changedFiles })).tests
    ).toEqual({ kind: 'related', commands: [['pytest', '-q', 'a.py', 'b.py']] })
    expect(
      taskTestPlan(facts({ customCommand: 'make test FILES={files}', changedFiles })).tests
    ).toEqual({ kind: 'related', commands: [['make', 'test', 'FILES=a.py b.py']] })
  })

  it("puts the changed Go packages in the author's command", () => {
    const go = { packageJson: null, goPackages, changedFiles: ['pkg/a/x.go', 'pkg/a/y.go'] }
    expect(taskTestPlan(facts({ ...go, customCommand: 'go test -race {packages}' })).tests).toEqual(
      { kind: 'related', commands: [['go', 'test', '-race', './pkg/a']] }
    )
  })

  it("runs nothing of the author's Go command when no change belongs to a package", () => {
    expect(
      taskTestPlan(
        facts({ goPackages, changedFiles: ['README.md'], customCommand: 'go test {packages}' })
      ).tests
    ).toEqual({ kind: 'none' })
  })

  it("runs only the typecheck when nothing can say which tests are the task's", () => {
    const mocha = JSON.stringify({ scripts: { test: 'mocha', typecheck: 'tsc --noEmit' } })
    for (const customCommand of [null, '  ']) {
      expect(taskTestPlan(facts({ packageJson: mocha, customCommand }))).toEqual({
        typecheck: ['npm', 'run', 'typecheck'],
        tests: { kind: 'none' }
      })
    }
  })

  it('runs no tests when the task changes nothing a test covers', () => {
    expect(taskTestPlan(facts({ changedFiles: ['README.md'] })).tests).toEqual({ kind: 'none' })
    expect(
      taskTestPlan(facts({ changedFiles: [], customCommand: 'pytest {files}' })).tests
    ).toEqual({ kind: 'none' })
  })
})

describe('detectedTaskTestCommands', () => {
  it("shows the related run of the project's runner and Go's, with their places", () => {
    expect(detectedTaskTestCommands(pkg('vitest run'), false)).toEqual([
      'npm exec -- vitest related --run --passWithNoTests {files}'
    ])
    expect(detectedTaskTestCommands(pkg('jest'), true)).toEqual([
      'npm exec -- jest --passWithNoTests --findRelatedTests {files}',
      'go test {packages}'
    ])
    expect(detectedTaskTestCommands(null, true)).toEqual(['go test {packages}'])
  })

  it('detects nothing for another runner or no project file', () => {
    expect(detectedTaskTestCommands(pkg('mocha'), false)).toEqual([])
    expect(detectedTaskTestCommands(null, false)).toEqual([])
  })
})
