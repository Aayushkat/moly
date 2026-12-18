import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, win32 } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { findCli } from '../src/main/agents/find-cli'
import { shellQuote, shPath } from '../src/main/shell-quote'
import { ECHO_CLI } from './fixtures/fake-cli'
import { fakeBin, fakeLaunchers } from './fixtures/fake-launchers'
import { gitArgv, run } from './fixtures/fake-github-ssh.mjs'
import { fixtureGitEnv, runGit } from './fixtures/git'
import { pathOf, shell, systemPath } from './fixtures/platform'
import { hostPlatform } from './test-home'

const exec = promisify(execFile)

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'moly-fake-cli-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

it('mac: one sh launcher that starts the script with node', () => {
  expect(fakeLaunchers('gh', '/n/node', '/f/gh', 'mac')).toEqual([
    { name: 'gh', text: "#!/bin/sh\nexec '/n/node' '/f/gh' \"$@\"\n", mode: 0o755 }
  ])
})

it('windows: npm-shaped gh.cmd and sh twin around gh.cjs, which findCli resolves to node and the entry', async () => {
  const bin = 'C:\\t\\bin'
  const files = fakeLaunchers('gh', 'C:\\Program Files\\nodejs\\node.exe', 'C:\\f\\gh', 'windows')
  expect(files.map(({ name, mode }) => [name, mode])).toEqual([
    ['gh.cjs', 0o644],
    ['gh.cmd', 0o755],
    ['gh', 0o755]
  ])
  expect(files[2]?.text).toBe(
    '#!/bin/sh\nexec \'C:/Program Files/nodejs/node.exe\' "$(dirname "$0")/gh.cjs" "$@"\n'
  )
  const disk = new Map(files.map((file) => [win32.join(bin, file.name), file.text]))
  disk.set('C:\\nodejs\\node.exe', '')
  const deps = {
    platform: 'windows' as const,
    env: { PATHEXT: '.COM;.EXE;.BAT;.CMD' },
    realHome: 'C:\\Users\\a',
    isFile: async (path: string) => disk.has(path),
    readText: async (path: string) => disk.get(path) ?? ''
  }
  expect(await findCli('gh', `${bin};C:\\nodejs`, deps)).toEqual({
    command: 'C:\\nodejs\\node.exe',
    args: [win32.join(bin, 'gh.cjs')]
  })
})

it('windows: the entry runs the script as argv[1], whatever its path holds', async () => {
  const script = join(dir, "50% a b'c", 'echo.mjs')
  await mkdir(join(dir, "50% a b'c"))
  await writeFile(script, "console.log(process.argv.slice(1).join('|'))\n")
  const [entry] = fakeLaunchers('gh', process.execPath, script, 'windows')
  if (entry === undefined) throw new Error('no entry file')
  await writeFile(join(dir, entry.name), entry.text)
  const { stdout } = await exec(process.execPath, [join(dir, entry.name), 'a', 'b c'])
  expect(stdout).toBe(`${script}|a|b c\n`)
})

it('fakeBin puts a fake on PATH under the name a test needs', async () => {
  const bin = await fakeBin(join(dir, 'real tools'), { codex: ECHO_CLI })
  const { stdout } = await exec(await shell(), ['-c', 'codex "$@"', 'sh', 'exec', 'hello world'], {
    env: { ...process.env, PATH: pathOf(bin, systemPath()), ECHO_ENV: 'MARK', MARK: 'm' }
  })
  expect(stdout).toBe(`${ECHO_CLI}\nexec\nhello world\n--env--\nMARK=m\n`)
})

it.each([
  ["git-upload-pack 'o/r.git'", ['upload-pack', 'o/r.git']],
  ["git-receive-pack 'it'\\''s/r.git'", ['receive-pack', "it's/r.git"]],
  ["git-upload-pack 'a'\\!'b c'", ['upload-pack', 'a!b c']]
])('fake github ssh turns %s into git %j', (command, argv) => {
  expect(gitArgv(command)).toEqual(argv)
})

it('fake github ssh runs git with an argv array in the root folder, no shell', () => {
  const spawn = vi.fn(() => ({ status: 3 }))
  expect(
    run(
      ['/root', '-o', 'SendEnv=GIT_PROTOCOL', 'git@github.com', "git-upload-pack 'o/r.git'"],
      spawn
    )
  ).toBe(3)
  expect(spawn).toHaveBeenCalledWith('git', ['upload-pack', 'o/r.git'], {
    cwd: '/root',
    stdio: 'inherit'
  })
})

it('fake github ssh clones and pushes against a local bare repository', async () => {
  const env = fixtureGitEnv(dir)
  const github = join(dir, 'github')
  await runGit(env, dir, 'init', '--bare', '-q', '-b', 'main', join(github, 'o', 'r.git'))
  const ssh = [process.execPath, resolve('tests/fixtures/fake-github-ssh.mjs'), github]
    .map((part) => shellQuote(shPath(part, hostPlatform)))
    .join(' ')
  const config = ['-c', 'ssh.variant=simple', '-c', `core.sshCommand=${ssh}`]
  const clone = join(dir, 'clone')
  await runGit(env, dir, ...config, 'clone', '-q', 'git@github.com:o/r.git', clone)
  await runGit(env, clone, 'commit', '-q', '--allow-empty', '-m', 'first')
  await runGit(env, clone, ...config, 'push', '-q', 'origin', 'HEAD:main')
  expect(await runGit(env, join(github, 'o', 'r.git'), 'log', '--format=%s', 'main')).toBe('first')
})
