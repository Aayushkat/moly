import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { getPriority, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fullRunFailure,
  fullRunSetupCommand,
  fullRunSteps,
  runFullRun,
  type FullRunWatch
} from '../../src/main/orchestrator/full-run'
import { runProjectTests } from '../../src/main/orchestrator/project-tests'

// The real runner unless a test swaps in its own.
vi.mock('../../src/main/orchestrator/project-tests', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/orchestrator/project-tests')>()
  return { ...actual, runProjectTests: vi.fn(actual.runProjectTests) }
})

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

let repo: string

function commit(scripts: Record<string, string>, files: Record<string, string> = {}): string {
  for (const [name, content] of Object.entries(files)) writeFileSync(join(repo, name), content)
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'fake', scripts }))
  writeFileSync(
    join(repo, 'package-lock.json'),
    JSON.stringify({ name: 'fake', lockfileVersion: 3, packages: { '': { name: 'fake' } } })
  )
  git(repo, 'add', '-A')
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'c')
  return git(repo, 'rev-parse', 'HEAD')
}

const noWatch: FullRunWatch = {
  planned: () => {},
  started: () => {},
  ended: () => {},
  line: () => {}
}

const run = (
  sha: string,
  signal = new AbortController().signal,
  setupCommand: string | null = null,
  fullRunCommand: string | null = null,
  watch = noWatch
): ReturnType<typeof runFullRun> =>
  runFullRun({
    repoPath: repo,
    commit: sha,
    setupCommand,
    fullRunCommand,
    env: process.env,
    shell: { platform: 'mac', bash: null },
    signal,
    watch
  })
const copies = (): number => git(repo, 'worktree', 'list').split('\n').length

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'full-run-test-'))
  git(repo, 'init', '-q')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(repo, { recursive: true, force: true })
})

const ok = (name: string): string => `node -e "console.log('${name}')"`
const bad = (name: string): string => `node -e "console.log('${name} broke');process.exit(1)"`

it('runs test, then build, then e2e, and removes the copy', async () => {
  const sha = commit({ test: ok('t'), build: ok('b'), e2e: ok('e') })
  expect(await run(sha)).toEqual({ kind: 'passed' })
  expect(copies()).toBe(1)
})

it('stops at the first red step and names it with its output', async () => {
  const sha = commit({ test: ok('t'), build: bad('build'), e2e: bad('e2e') })
  const result = await run(sha)
  expect(result).toMatchObject({ kind: 'failed', step: 'build', script: 'build' })
  expect(result.kind === 'failed' ? result.output : '').toContain('build broke')
  expect(copies()).toBe(1)
})

it('reports a failed install as the setup step, not as a test failure', async () => {
  commit({ test: ok('t') })
  writeFileSync(join(repo, 'package-lock.json'), '{ not json')
  git(repo, 'add', '-A')
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'bad lock')
  expect(await run(git(repo, 'rev-parse', 'HEAD'))).toMatchObject({
    kind: 'failed',
    step: 'setup'
  })
})

it('runs only the custom command, without installing, and reports its failure as that command', async () => {
  const sha = commit({ test: bad('script'), build: bad('script') })
  writeFileSync(join(repo, 'package-lock.json'), '{ not json')
  git(repo, 'add', '-A')
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'bad lock')
  const badLock = git(repo, 'rev-parse', 'HEAD')
  expect(await run(badLock, undefined, null, 'node -e process.exit(0)')).toEqual({ kind: 'passed' })
  expect(await run(sha, undefined, null, ' node  -e process.exit(2)')).toMatchObject({
    kind: 'failed',
    step: 'command',
    command: 'node -e process.exit(2)'
  })
  expect(copies()).toBe(1)
})

it('runs the custom command in a project without a package.json', async () => {
  writeFileSync(join(repo, 'README'), 'x')
  git(repo, 'add', '-A')
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'c')
  expect(await run(git(repo, 'rev-parse', 'HEAD'), undefined, null, 'node -v')).toEqual({
    kind: 'passed'
  })
})

it('sets up with the setting as a shell command instead of npm', async () => {
  const sha = commit({ test: ok('t') })
  const result = await run(sha, undefined, 'echo set up && exit 3')
  expect(result).toMatchObject({ kind: 'failed', step: 'setup' })
  expect(result.kind === 'failed' ? result.output : '').toContain('set up')
})

it('sets up with the setting, else the lockfile, else npm install', () => {
  expect(fullRunSetupCommand('bun install', ['package.json', 'package-lock.json'])).toBe(
    'bun install'
  )
  expect(fullRunSetupCommand(null, ['package.json', 'pnpm-lock.yaml'])).toBe(
    'pnpm install --frozen-lockfile'
  )
  expect(fullRunSetupCommand(null, ['package.json'])).toBe('npm install')
})

it('removes the copy when the run is stopped', async () => {
  const sha = commit({ test: ok('t') })
  const controller = new AbortController()
  controller.abort(new Error('quitting'))
  await expect(run(sha, controller.signal)).rejects.toThrow('quitting')
  expect(copies()).toBe(1)
})

it('has nothing to run on a commit without package.json', async () => {
  writeFileSync(join(repo, 'a.txt'), 'x')
  git(repo, 'add', '-A')
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'c')
  await expect(run(git(repo, 'rev-parse', 'HEAD'))).resolves.toEqual({ kind: 'nothing-to-run' })
  expect(copies()).toBe(1)
})

it('has nothing to run when package.json has no test, build or e2e script', async () => {
  const sha = commit({ lint: ok('l') })
  await expect(run(sha)).resolves.toEqual({ kind: 'nothing-to-run' })
  expect(copies()).toBe(1)
})

it('cannot run when package.json is not valid JSON, rather than having nothing to run', async () => {
  writeFileSync(join(repo, 'package.json'), '{ "scripts": ')
  git(repo, 'add', '-A')
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'c')
  await expect(run(git(repo, 'rev-parse', 'HEAD'))).rejects.toThrow('not valid JSON')
  expect(copies()).toBe(1)
})

it('names an unknown commit instead of running', async () => {
  commit({ test: ok('t') })
  await expect(run('0'.repeat(40))).rejects.toThrow('temporary copy')
  expect(copies()).toBe(1)
})

it('does not build twice when e2e runs the build', () => {
  expect(
    fullRunSteps(
      JSON.stringify({ scripts: { test: 'vitest run', build: 'x', e2e: 'npm run build && pw' } })
    ).map((s) => s.step)
  ).toEqual(['test', 'e2e'])
})

it('does not mistake another build script for the build', () => {
  expect(
    fullRunSteps(JSON.stringify({ scripts: { build: 'x', e2e: 'npm run build:prod && pw' } })).map(
      (s) => s.step
    )
  ).toEqual(['build', 'e2e'])
})

it('ignores blank scripts', () => {
  expect(
    fullRunSteps(JSON.stringify({ scripts: { test: 'vitest', build: ' ' } })).map((s) => s.step)
  ).toEqual(['test'])
})

it('takes test:e2e when there is no e2e, and skips what the project lacks', () => {
  expect(
    fullRunSteps(JSON.stringify({ scripts: { 'test:e2e': 'pw' } })).map((s) => s.script)
  ).toEqual(['test:e2e'])
})

describe('re-running failed unit tests', () => {
  const name = 'tests/a.test.ts > suite > does (a) thing'
  const failing = `console.log(' FAIL  ${name}');process.exit(1)`
  const unitTests = (rerun: string): string =>
    `if (process.argv.includes('-t')) { ${rerun} } else { ${failing} }`
  const withTests = (rerun: string, scripts: Record<string, string> = {}): string =>
    commit({ test: 'node t.js', ...scripts }, { 't.js': unitTests(rerun) })

  it('passes with the flaky test named when it passes on its own', async () => {
    const sha = withTests(`console.log('Tests  1 passed (1)')`)
    expect(await run(sha)).toEqual({ kind: 'passed', flaky: [name] })
    expect(copies()).toBe(1)
  })

  it('reads each step once: it ends before its re-runs, which stay out of its lines', async () => {
    const seen: string[] = []
    const watch: FullRunWatch = {
      planned: (steps) => seen.push(`planned ${steps.join(' ')}`),
      started: () => seen.push('started'),
      ended: ({ passed }) => seen.push(`ended ${passed}`),
      line: (line) => {
        if (line.includes(name) || line.includes('passed')) seen.push(line.trim())
      }
    }
    await run(withTests(`console.log('Tests  1 passed (1)')`), undefined, null, null, watch)
    expect(seen).toEqual([
      'planned setup test',
      'started',
      'ended true',
      'started',
      `FAIL  ${name}`,
      'ended false'
    ])
  })

  it('passes the file and the escaped title to the re-run', async () => {
    const expected = JSON.stringify(['tests/a.test.ts', '-t', '^suite does \\(a\\) thing$'])
    const sha = withTests(
      `console.log(JSON.stringify(process.argv.slice(2)) === ${JSON.stringify(expected)} ? 'Tests  1 passed (1)' : 'wrong args')`
    )
    expect(await run(sha)).toMatchObject({ kind: 'passed' })
  })

  it('stays red, naming only the tests that failed twice', async () => {
    const sha = withTests(`console.log(' FAIL  ${name}');process.exit(1)`)
    expect(await run(sha)).toMatchObject({ kind: 'failed', step: 'test', failedTests: [name] })
  })

  it('counts a re-run that ran no test as a failure', async () => {
    const sha = withTests(`console.log('No test files found')`)
    expect(await run(sha)).toMatchObject({ kind: 'failed', failedTests: [name] })
  })

  it('does not re-run a failed build', async () => {
    const sha = withTests(`console.log('Tests  1 passed (1)')`, {
      test: 'node -e 0',
      build: bad('build')
    })
    expect(await run(sha)).toMatchObject({ kind: 'failed', step: 'build' })
  })
})

describe('re-running failed e2e tests', () => {
  const names = [
    '[development] › e2e/a.spec.ts:12:3 › opens a task',
    '[development] › e2e/b.spec.ts:24:3 › saves a task'
  ]
  const summary = `  2 failed\n    ${names.join('\n    ')}`
  const withE2e = (rerun: string, script = 'e2e'): string =>
    commit(
      { [script]: 'node e.js' },
      {
        'e.js': `
          const fs = require('node:fs')
          const assert = require('node:assert/strict')
          const args = process.argv.slice(2)
          if (!args.length) {
            fs.writeFileSync('batch-cwd', process.cwd())
            console.log(${JSON.stringify(summary)})
            process.exit(1)
          }
          assert.equal(args.length, 1)
          assert(${JSON.stringify(['e2e/a\\.spec\\.ts:12', 'e2e/b\\.spec\\.ts:24'])}.includes(args[0]))
          assert.equal(process.cwd(), fs.readFileSync('batch-cwd', 'utf8'))
          assert(!fs.existsSync(args[0].includes(':12') ? 'reran-a' : 'reran-b'))
          fs.writeFileSync(args[0].includes(':12') ? 'reran-a' : 'reran-b', '')
          ${rerun}
        `
      }
    )

  it.each(['e2e', 'test:e2e'])(
    'passes with every flaky test named, re-running alone with the %s script',
    async (script) => {
      const sha = withE2e(`console.log('  1 passed (1s)')`, script)
      expect(await run(sha)).toEqual({ kind: 'passed', flaky: names })
      expect(copies()).toBe(1)
    }
  )

  it('stays red, naming only the e2e test that failed twice', async () => {
    const sha = withE2e(`
      if (args[0].includes(':12')) console.log('  1 passed (1s)')
      else { console.log('  1 failed'); process.exit(1) }
    `)
    expect(await run(sha)).toMatchObject({
      kind: 'failed',
      step: 'e2e',
      script: 'e2e',
      failedTests: [names[1]]
    })
    expect(copies()).toBe(1)
  })

  it('keeps e2e failures red when the re-run ran no tests', async () => {
    const sha = withE2e(`console.log('No tests found')`)
    expect(await run(sha)).toMatchObject({ kind: 'failed', step: 'e2e', failedTests: names })
  })

  it('keeps an e2e script failure without named tests red', async () => {
    const sha = commit({ e2e: bad('e2e') })
    expect(await run(sha)).toMatchObject({ kind: 'failed', step: 'e2e' })
  })

  it('runs the build inside the e2e script again', async () => {
    const sha = commit(
      { build: 'node build.js', e2e: 'npm run build && node e.js' },
      {
        'build.js': `
          const fs = require('node:fs')
          const count = fs.existsSync('build-count') ? Number(fs.readFileSync('build-count')) : 0
          fs.writeFileSync('build-count', String(count + 1))
        `,
        'e.js': `
          const assert = require('node:assert/strict')
          const count = Number(require('node:fs').readFileSync('build-count'))
          if (process.argv.length === 2) {
            assert.equal(count, 1)
            console.log(${JSON.stringify(`  1 failed\n    ${names[0]}`)})
            process.exit(1)
          }
          assert.equal(count, 2)
          console.log('  1 passed (1s)')
        `
      }
    )
    expect(await run(sha)).toEqual({ kind: 'passed', flaky: [names[0]] })
  })
})

it('runs the setup, the scripts and the custom command at a lower priority', async () => {
  const lowered = 'node lowered.js'
  const sha = commit(
    { test: lowered },
    {
      'lowered.js':
        'process.exit(require("os").getPriority() > Number(process.env.PARENT_PRIORITY) ? 0 : 1)'
    }
  )
  vi.stubEnv('PARENT_PRIORITY', String(getPriority()))
  expect(await run(sha, undefined, lowered)).toEqual({ kind: 'passed' })
  expect(await run(sha, undefined, null, lowered)).toEqual({ kind: 'passed' })
})

it('runs setup and each step through Git Bash on Windows, below normal priority', async () => {
  const bash = 'C:\\Program Files\\Git\\bin\\bash.exe'
  const sha = commit({ test: ok('t') })
  const runner = vi.mocked(runProjectTests)
  runner.mockResolvedValueOnce({ passed: true, code: 0, output: '' })
  runner.mockResolvedValueOnce({ passed: true, code: 0, output: '' })
  const result = await runFullRun({
    repoPath: repo,
    commit: sha,
    setupCommand: 'npm ci',
    fullRunCommand: null,
    env: {},
    shell: { platform: 'windows', bash },
    signal: new AbortController().signal,
    watch: noWatch
  })
  expect(result).toEqual({ kind: 'passed' })
  expect(runner.mock.calls.map(([command, o]) => [command, o.lowPriority])).toEqual([
    [[bash, '-c', 'npm ci'], true],
    [[bash, '-c', 'npm run test'], true]
  ])
})

describe('what a red run keeps for its fix goal', () => {
  const vitestOutput = ' FAIL  tests/a.test.ts > adds\nAssertionError: expected 1 to be 2\n'

  it('keeps the script and the tests that failed twice', () => {
    expect(
      fullRunFailure({
        kind: 'failed',
        step: 'e2e',
        script: 'test:e2e',
        output: vitestOutput,
        failedTests: ['[development] › e2e/a.spec.ts:12:3 › opens a task']
      })
    ).toEqual({
      step: 'e2e',
      script: 'test:e2e',
      tests: ['[development] › e2e/a.spec.ts:12:3 › opens a task']
    })
  })

  it('names the failed tests from the output when the run did not re-run them', () => {
    expect(
      fullRunFailure({ kind: 'failed', step: 'test', script: 'test', output: vitestOutput })
    ).toEqual({ step: 'test', script: 'test', tests: ['tests/a.test.ts > adds'] })
    expect(
      fullRunFailure({ kind: 'failed', step: 'test', script: 'test', output: 'Killed\n' })
    ).toEqual({ step: 'test', script: 'test', tests: [] })
  })

  it("keeps the build script and the author's command without tests", () => {
    expect(
      fullRunFailure({ kind: 'failed', step: 'build', script: 'build', output: vitestOutput })
    ).toEqual({ step: 'build', script: 'build' })
    expect(
      fullRunFailure({ kind: 'failed', step: 'command', command: 'make check', output: '' })
    ).toEqual({ step: 'command', command: 'make check' })
  })

  it('keeps nothing when the install failed', () => {
    expect(fullRunFailure({ kind: 'failed', step: 'setup', output: 'npm ERR!' })).toBeUndefined()
  })
})
