import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installGuards } from '../../src/main/finish/git-hooks'
import { ECHO_CLI, fakeCommand } from '../fixtures/fake-cli'
import { fakeBin } from '../fixtures/fake-launchers'
import { codexExecutableEnv, guardPaths, runShim } from '../fixtures/guards'
import { systemPath } from '../fixtures/platform'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/moly' } }))

const TOKEN = 'wrapper-test-token'
const SESSION_CONFIG = JSON.stringify({
  mcp_servers: {
    molylab: {
      url: 'http://127.0.0.1:1234/mcp/s1',
      http_headers: { Authorization: `Bearer ${TOKEN}` },
      default_tools_approval_mode: 'approve'
    }
  }
})
const KEYCHAIN_DENY = '"/Users/a b/Library/Keychains"="deny"'
let dir: string
let codex: Record<string, string>
let wrapper: string

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'moly-wrapper-'))
  const paths = guardPaths(join(dir, 'home'))
  await installGuards(paths)
  wrapper = paths.codexWrapperFile
  const bin = await fakeBin(join(dir, 'bin'), { codex: ECHO_CLI })
  codex = codexExecutableEnv(fakeCommand(bin, 'codex'))
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function run(
  args: string[],
  extraEnv: Record<string, string> = {}
): Promise<{ argv: string[]; env: string[] }> {
  const { stdout } = await runShim(wrapper, args, {
    env: {
      PATH: systemPath(),
      ...codex,
      MOLY_CODEX_CREDENTIAL_DENY: KEYCHAIN_DENY,
      CODEX_CONFIG: SESSION_CONFIG,
      ECHO_ENV: '*',
      ...extraEnv
    }
  })
  const lines = stdout.split('\n').filter(Boolean)
  const split = lines.indexOf('--env--')
  return { argv: lines.slice(1, split), env: lines.slice(split + 1) }
}

it('app-server and its children never see the session config that carries the MCP credentials', async () => {
  const { argv, env } = await run(['app-server', '--listen', 'stdio://'])
  expect(env.some((line) => line.startsWith('CODEX_CONFIG='))).toBe(false)
  expect(env.some((line) => line.startsWith('MOLY_CODEX_CREDENTIAL_DENY='))).toBe(false)
  expect(env.join('\n')).not.toContain(TOKEN)
  expect(argv.join('\n')).not.toContain(TOKEN)
  expect(argv.slice(-2)).toEqual(['--listen', 'stdio://'])
})

it('app-server gets no MCP or shell policy flags, so neither replaces the account config', async () => {
  const { argv } = await run(['app-server'])
  expect(
    argv.filter((a) => a.startsWith('mcp_servers.') || a.startsWith('shell_environment'))
  ).toEqual([])
  expect(argv).toContain('approval_policy="never"')
})

it('other codex subcommands pass through untouched, without the session config', async () => {
  const { argv, env } = await run(['--version'])
  expect(argv).toEqual(['--version'])
  expect(env.join('\n')).not.toContain(TOKEN)
})

const GIT_WRITES = '"/r/.git/worktrees/a b"="write","/r/.git/objects"="write"'
const FILESYSTEM = 'permissions.moly-full-access.filesystem='

function filesystemFlag(argv: string[]): string | undefined {
  const at = argv.findIndex((a) => a.startsWith(FILESYSTEM))
  return at > 0 && argv[at - 1] === '-c' ? argv[at].slice(FILESYSTEM.length) : undefined
}

it('app-server refuses to start without the keychain deny', async () => {
  await expect(run(['app-server'], { MOLY_CODEX_CREDENTIAL_DENY: '' })).rejects.toThrow(
    /MOLY_CODEX_CREDENTIAL_DENY is not set/
  )
})

it('app-server adds the git writes to the same Full access table, leaving every other flag as is', async () => {
  const plain = await run(['app-server', '--listen', 'stdio://'])
  const granted = await run(['app-server', '--listen', 'stdio://'], {
    MOLY_CODEX_GIT_WRITES: GIT_WRITES
  })
  expect(filesystemFlag(granted.argv)).toBe(`{${KEYCHAIN_DENY},${GIT_WRITES}}`)
  const rest = (argv: string[]): string[] => argv.filter((a) => !a.startsWith(FILESYSTEM))
  expect(rest(granted.argv)).toEqual(rest(plain.argv))
  expect(granted.env.some((line) => line.startsWith('MOLY_CODEX_GIT_WRITES='))).toBe(false)
})

it('other codex subcommands get no filesystem table', async () => {
  const { argv, env } = await run(['--version'], { MOLY_CODEX_GIT_WRITES: GIT_WRITES })
  expect(argv).toEqual(['--version'])
  expect(env.some((line) => line.startsWith('MOLY_CODEX_GIT_WRITES='))).toBe(false)
  expect(env.some((line) => line.startsWith('MOLY_CODEX_CREDENTIAL_DENY='))).toBe(false)
})
