import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { planText, runPlan, shLauncher } from '../../../src/main/guards/launcher-sh'
import { guardPolicy } from '../../fixtures/guard-policy'
import { onMac } from '../../fixtures/platform'

let root: string, launchers: string, bin: string, marker: string

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'moly-launcher-')))
  launchers = join(root, 'launchers')
  bin = join(root, 'bin')
  marker = join(root, 'started')
  await mkdir(launchers)
  await mkdir(bin)
  // Prints each argument NUL-terminated, then NODE_OPTIONS, ELECTRON_RUN_AS_NODE and stdin. The cases
  // that start it are macOS-only: on Windows the policy finds the real program with findCli, which
  // takes no sh script.
  await writeFile(
    join(bin, 'gh'),
    `#!/bin/sh\n: > '${marker}'\nprintf '%s\\0' "$@"\nprintf '[%s][%s]' "\${NODE_OPTIONS-unset}" "\${ELECTRON_RUN_AS_NODE-unset}"\ncat\n`,
    { mode: 0o755 }
  )
})
afterEach(() => rm(root, { recursive: true, force: true }))

const UNAVAILABLE = 'guard unavailable'
const SANDBOX_EXEC = '/usr/bin/sandbox-exec'

async function writeLauncher(policy = guardPolicy()): Promise<string> {
  const file = join(launchers, 'gh')
  await writeFile(
    file,
    shLauncher({
      ...policy,
      policy: policy.script,
      name: 'gh',
      ownDir: launchers,
      drop: ['ELECTRON_RUN_AS_NODE'],
      unavailable: UNAVAILABLE
    }),
    { mode: 0o755 }
  )
  return file
}

interface Result {
  code: number
  stdout: string
  stderr: string
}

function run(
  file: string,
  args: string[],
  env: Record<string, string> = {},
  stdin = ''
): Promise<Result> {
  return new Promise((done) => {
    const child = execFile(
      file,
      args,
      { env: { PATH: `${launchers}:${bin}:/usr/bin:/bin`, ...env } },
      (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, stdout, stderr })
    )
    child.stdin?.end(stdin)
  })
}

it.runIf(onMac)(
  'hands every argument to the real program byte for byte, with the caller env and stdin',
  async () => {
    const args = ['a b', "'", '"', '$(id)', '`', '*', 'line\nbreak', '', '--inspect-brk', '-e', 'x']
    const result = await run(
      await writeLauncher(),
      args,
      { NODE_OPTIONS: `--require ${join(root, 'missing.js')}`, ELECTRON_RUN_AS_NODE: '1' },
      'from stdin'
    )
    expect(result).toEqual({
      code: 0,
      stdout: `${args.map((arg) => `${arg}\0`).join('')}[--require ${join(root, 'missing.js')}][unset]from stdin`,
      stderr: ''
    })
  }
)

it.runIf(onMac)('asks the policy with NODE_OPTIONS unset, not empty', async () => {
  const seen = join(root, 'policy-node-options')
  const runner = join(root, 'runner')
  await writeFile(
    runner,
    `#!/bin/sh\nprintf '%s' "\${NODE_OPTIONS-unset}" > '${seen}'\nexec '${process.execPath}' "$@"\n`,
    { mode: 0o755 }
  )
  const result = await run(await writeLauncher({ ...guardPolicy(), runner }), ['pr', 'view'], {
    NODE_OPTIONS: '--max-old-space-size=64'
  })
  expect(await readFile(seen, 'utf8')).toBe('unset')
  expect(result.stdout.endsWith('[--max-old-space-size=64][unset]')).toBe(true)
})

it.runIf(onMac)('passes the real program exit status to the caller', async () => {
  await writeFile(join(bin, 'gh'), '#!/bin/sh\nexit 7\n', { mode: 0o755 })
  expect((await run(await writeLauncher(), ['pr', 'view'])).code).toBe(7)
})

it.runIf(existsSync(SANDBOX_EXEC))('runs where no file can be written', async () => {
  await writeFile(join(bin, 'gh'), '#!/bin/sh\nprintf "%s\\0" "$@"\n', { mode: 0o755 })
  const launcher = await writeLauncher()
  const profile = '(version 1)(allow default)(deny file-write* (subpath "/"))'
  const result = await run(SANDBOX_EXEC, ['-p', profile, launcher, 'pr', 'view'])
  expect(result).toMatchObject({ code: 0, stderr: '' })
  expect(result.stdout.startsWith('pr\0view\0')).toBe(true)
})

it.runIf(onMac)('refuses a program whose path holds a line break, saying why', async () => {
  const odd = join(root, 'a\nb')
  await mkdir(odd)
  await writeFile(join(odd, 'gh'), '#!/bin/sh\n', { mode: 0o755 })
  const result = await run(await writeLauncher(), ['pr', 'view'], {
    PATH: `${launchers}:${odd}:/usr/bin:/bin`
  })
  expect(result).toEqual({
    code: 1,
    stdout: '',
    stderr: 'gh did not run: a path or setting it needs holds a line break.\n'
  })
})

it.runIf(onMac)('runs a policy whose runner path holds spaces and quotes', async () => {
  const odd = join(root, 'run \'it" here')
  await mkdir(odd)
  await symlink(process.execPath, join(odd, 'node'))
  const result = await run(await writeLauncher({ ...guardPolicy(), runner: join(odd, 'node') }), [
    'pr',
    'view'
  ])
  expect(result.stdout.startsWith('pr\0view\0')).toBe(true)
})

it.runIf(onMac)('refuses with the policy verdict and never starts the real program', async () => {
  const result = await run(await writeLauncher(), ['pr', 'merge', '1'])
  expect(result.code).toBe(1)
  expect(result.stderr).toContain("blocked by this project's merge policy (pr)")
  expect(existsSync(marker)).toBe(false)
})

it.runIf(onMac).each([
  ['a missing policy file', async () => ({ ...guardPolicy(), script: join(root, 'missing.js') })],
  ['a missing runner', async () => ({ ...guardPolicy(), runner: join(root, 'missing-node') })],
  ['a policy that prints nothing', () => fakePolicy('')],
  [
    'a policy that exits 1',
    () => fakePolicy(`process.stdout.write('moly-run\\n/bin/echo\\n0\\n'); process.exitCode = 1`)
  ],
  ['a malformed plan', () => fakePolicy(`process.stdout.write('moly-run\\n/bin/echo\\n2\\n')`)]
])('%s refuses with 126 and the unavailable message', async (_, policy) => {
  const result = await run(await writeLauncher(await policy()), ['pr', 'view'])
  expect(result).toMatchObject({ code: 126, stdout: '' })
  expect(result.stderr.endsWith(`${UNAVAILABLE}\n`)).toBe(true)
  expect(existsSync(marker)).toBe(false)
})

async function fakePolicy(source: string): Promise<{ runner: string; script: string }> {
  const script = join(root, 'fake-policy.js')
  await writeFile(script, source)
  return { runner: process.execPath, script }
}

it('plans no run for a value that cannot travel as one line', () => {
  expect(planText({ verdict: 'run', path: '/a\nb', at: 0, args: [] })).toBeNull()
  expect(planText({ verdict: 'run', path: '/a', at: 1, args: ['-c', ''] })).toBeNull()
  expect(planText({ verdict: 'run', path: '/a', at: 1, args: ['x', 'y'] })).toBe(
    'moly-run\n/a\n1\ny\nx\n'
  )
})

it('plans an npm launcher as node.exe with its script first, unless a first argument must stay first', () => {
  const npm = { command: 'C:\\n\\node.exe', args: ['C:\\n\\gh.js'] }
  expect(runPlan(npm, { at: 0, args: ['-x'] })).toEqual({
    verdict: 'run',
    path: 'C:\\n\\node.exe',
    at: 0,
    args: ['C:\\n\\gh.js', '-x']
  })
  expect(runPlan(npm, { at: 1, args: ['-x'] })).toBeNull()
})

it('the bundled policy loads nothing but Node built-ins', async () => {
  const source = await readFile(guardPolicy().script, 'utf8')
  const loaded = [...source.matchAll(/require\(["']([^"']+)["']\)/g)].map((match) => match[1])
  expect(loaded.length).toBeGreaterThan(0)
  expect(loaded.filter((name) => !name.startsWith('node:'))).toEqual([])
})
