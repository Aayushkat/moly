import { ChildProcess, execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  narrowPlanExit,
  adapterCommand,
  agentCommandOverride,
  agentEnv,
  MODE_FOR_POLICY,
  confirmPolicy,
  isAutoFallbackLine,
  CLAUDE_AUTO_FALLBACK_LINE
} from '../../src/main/agents/adapters'
import type { CliCommand } from '../../src/main/agents/cli-command'
import { findCli } from '../../src/main/agents/find-cli'
import { codexCredentialDeny } from '../../src/main/agents/codex-deny'
import { resolveShellEnv, resolveShellPath } from '../../src/main/agents/shell-path'
import { paths } from '../../src/main/paths'
import type { Platform } from '../../src/shared/platform'
import { t } from '../../src/renderer/src/strings/t'
import { CLAUDE_PLAN_EXIT_OPTIONS } from '../fixtures/controlled-agent'
import { SHELL_TEST_TIMEOUT_MS } from '../fixtures/timeouts.mts'
import { onMac, systemPath } from '../fixtures/platform'

const system = vi.hoisted(() => ({ platform: 'mac' as Platform }))
vi.mock('../../src/main/platform', () => ({
  get platform() {
    return system.platform
  }
}))

vi.mock('../../src/main/agents/shell-path', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/agents/shell-path')>()),
  resolveShellEnv: vi.fn()
}))

vi.mock('../../src/main/agents/find-cli', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/agents/find-cli')>()
  return { ...actual, findCli: vi.fn(actual.findCli) }
})

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFile: vi.fn()
}))

let binDir: string

beforeEach(() => {
  vi.stubEnv('MOLY_RESOLVING_SHELL_ENV', '')
  binDir = mkdtempSync(join(tmpdir(), 'moly-bin-'))
})

afterEach(() => {
  system.platform = 'mac'
  vi.unstubAllEnvs()
  vi.mocked(execFile).mockReset()
  vi.mocked(resolveShellEnv).mockReset()
  rmSync(binDir, { recursive: true, force: true })
})

function stubCli(name: string, versionLine: string): string {
  const path = join(binDir, name)
  writeFileSync(path, '', { mode: 0o755 })
  stubVersion([path, ['--version']], versionLine)
  return path
}

function stubVersion(argv: [string, string[]], versionLine: string): void {
  vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
    const callback = args.at(-1)
    if (typeof callback !== 'function') throw new Error('Expected execFile callback')
    expect(args.slice(0, 2)).toEqual(argv)
    callback(null, { stdout: versionLine, stderr: '' })
    return new ChildProcess()
  })
}

const NPM = 'C:\\Users\\a\\AppData\\Roaming\\npm'

/** A CLI installed through npm on Windows, as findCli resolves its launcher. */
function npmCli(script: string, versionLine: string): CliCommand {
  const cli = { command: `${NPM}\\node.exe`, args: [`${NPM}\\node_modules\\${script}`] }
  vi.mocked(findCli).mockResolvedValueOnce(cli)
  stubVersion([cli.command, [...cli.args, '--version']], versionLine)
  return cli
}

it('adapterCommand without baseEnv drops login-shell GitHub tokens and keeps PATH', async () => {
  const names = [
    'GH_TOKEN',
    'GITHUB_TOKEN',
    'GITHUB_PERSONAL_ACCESS_TOKEN',
    'GITHUB_PAT',
    'GH_PAT',
    'GITHUB_OAUTH_TOKEN',
    'HOMEBREW_GITHUB_API_TOKEN',
    'GITHUB_API_TOKEN',
    'GH_ENTERPRISE_TOKEN',
    'GITHUB_ENTERPRISE_TOKEN'
  ]
  vi.mocked(resolveShellEnv).mockResolvedValue({
    PATH: binDir,
    ...Object.fromEntries(names.map((name) => [name, `tok-${name}`]))
  })
  vi.stubEnv('MOLY_AGENT_COMMAND', JSON.stringify(['fake-agent']))

  const { env } = await adapterCommand('claude', binDir, process.execPath)

  for (const name of names) expect(env).not.toHaveProperty(name)
  expect(env['PATH']).toBe(binDir)
})

it('adapterCommand("claude", "/nonexistent") rejects naming the folders it looked in', async () => {
  await expect(adapterCommand('claude', '/nonexistent', process.execPath, {})).rejects.toThrow(
    t('errors.notFoundInFolders', { bin: 'claude', folders: '/nonexistent' })
  )
})

it('adapterCommand("codex", <PATH with a stub codex>) runs the stub through the Moly wrapper and keeps PATH', async () => {
  const codex = stubCli('codex', 'codex-cli 0.165.0')
  const launch = await adapterCommand('codex', binDir, process.execPath, { PATH: systemPath() })
  expect(launch.command).toBe(process.execPath)
  expect(launch.args.at(-1)).toBe(
    createRequire(import.meta.url).resolve('@agentclientprotocol/codex-acp/dist/index.js')
  )
  expect(launch.env['CODEX_PATH']).toBe(paths.codexWrapper())
  expect(launch.env['MOLY_CODEX_EXECUTABLE']).toBe(codex)
  expect(launch.env).not.toHaveProperty('MOLY_CODEX_EXECUTABLE_ARGS')
  expect(launch.env['PATH']).toBe(binDir)
})

it('an npm codex on Windows: the version probe runs node.exe with codex.js, and the wrapper gets both', async () => {
  system.platform = 'windows'
  vi.stubEnv('APPDATA', 'C:\\AppData\\Roaming')
  vi.stubEnv('LOCALAPPDATA', 'C:\\AppData\\Local')
  vi.stubEnv('MOLY_USER_DATA', '/moly-data')
  const cli = npmCli('@openai\\codex\\bin\\codex.js', 'codex-cli 0.165.0')
  const launch = await adapterCommand('codex', NPM, process.execPath, {})
  expect(launch.env['CODEX_PATH']).toMatch(/[\\/]guards[\\/]codex\.cmd$/)
  expect(launch.env['MOLY_CODEX_EXECUTABLE']).toBe(cli.command)
  expect(launch.env['MOLY_CODEX_EXECUTABLE_ARGS']).toBe(JSON.stringify(cli.args))
})

it("on Windows Codex's Full access profile denies the credential stores named by Moly's own AppData", async () => {
  system.platform = 'windows'
  const appData = { APPDATA: 'C:\\AppData\\Roaming', LOCALAPPDATA: 'C:\\AppData\\Local' }
  for (const [name, value] of Object.entries(appData)) vi.stubEnv(name, value)
  vi.stubEnv('MOLY_USER_DATA', '/moly-data')
  npmCli('@openai\\codex\\bin\\codex.js', 'codex-cli 0.165.0')
  const launch = await adapterCommand('codex', NPM, process.execPath, { APPDATA: 'C:\\elsewhere' })
  expect(launch.env['MOLY_CODEX_CREDENTIAL_DENY']).toBe(
    codexCredentialDeny({
      platform: 'windows',
      appData: appData.APPDATA,
      localAppData: appData.LOCALAPPDATA,
      secretsVault: paths.secretsVault()
    })
  )
})

it('on Windows a Codex launch without AppData stops with a clear message', async () => {
  system.platform = 'windows'
  vi.stubEnv('APPDATA', '')
  vi.stubEnv('MOLY_USER_DATA', '/moly-data')
  npmCli('@openai\\codex\\bin\\codex.js', 'codex-cli 0.165.0')
  await expect(adapterCommand('codex', NPM, process.execPath, {})).rejects.toThrow(
    t('errors.isolation.noAppData')
  )
})

it('an npm claude on Windows hands the adapter its script, which the adapter runs with its own Node', async () => {
  const cli = npmCli('@anthropic-ai\\claude-code\\cli.js', '2.1.319 (Claude Code)')
  const launch = await adapterCommand('claude', NPM, process.execPath, {})
  expect(launch.env['CLAUDE_CODE_EXECUTABLE']).toBe(cli.args[0])
})

it('an npm grok on Windows starts as node.exe with grok.js, then agent stdio', async () => {
  const cli = npmCli('grok\\dist\\grok.js', 'grok 1.0.77')
  const launch = await adapterCommand('grok', NPM, process.execPath, {})
  expect([launch.command, launch.args]).toEqual([cli.command, [...cli.args, 'agent', 'stdio']])
})

it("Codex's Full access profile denies reads of the real home's keychain files, even when HOME is moved", async () => {
  stubCli('codex', 'codex-cli 0.165.0')
  vi.stubEnv('MOLY_REAL_HOME', '/Users/some one')
  const launch = await adapterCommand('codex', binDir, process.execPath, {
    PATH: systemPath(),
    HOME: '/strict/home'
  })
  const entries = launch.env['MOLY_CODEX_CREDENTIAL_DENY'] ?? ''
  expect(parseToml(`filesystem = {${entries}}`).filesystem).toEqual({
    '/Users/some one/Library/Keychains': 'deny'
  })
})

it.runIf(onMac && process.env['MOLY_TEST_LOGIN_SHELL'] === '1')(
  'resolveShellPath("/bin/zsh") returns a PATH containing "/usr/bin"',
  async () => {
    vi.stubEnv('PATH', '/nonexistent')
    const path = await resolveShellPath('/bin/zsh')
    expect(path.split(':')).toContain('/usr/bin')
  },
  SHELL_TEST_TIMEOUT_MS
)

it.runIf(onMac)(
  'resolves PATH from a controlled executable with marker-delimited env',
  async () => {
    vi.stubEnv('PATH', '/nonexistent')
    const shell = join(binDir, 'shell')
    writeFileSync(
      shell,
      '#!/bin/sh\nprintf "noise__MOLY_SHELL_ENV__PATH=/controlled/bin:/usr/bin\\0__MOLY_SHELL_ENV__"\n',
      { mode: 0o755 }
    )
    expect(await resolveShellPath(shell)).toBe('/controlled/bin:/usr/bin')
  },
  SHELL_TEST_TIMEOUT_MS
)

it('env is baseEnv minus ANTHROPIC_* and CLAUDE_CODE_OAUTH_TOKEN, plus DISABLE_AUTOUPDATER=1', () => {
  const env = agentEnv(
    {
      CLAUDE_CONFIG_DIR: '/x',
      ANTHROPIC_API_KEY: 'stray-key',
      ANTHROPIC_AUTH_TOKEN: 'stray-token',
      ANTHROPIC_BASE_URL: 'https://proxy.invalid',
      CLAUDE_CODE_OAUTH_TOKEN: 'stray-oauth-token',
      PATH: systemPath()
    },
    binDir
  )
  expect(env).toEqual({ CLAUDE_CONFIG_DIR: '/x', DISABLE_AUTOUPDATER: '1', PATH: binDir })
})

it('env on Windows drops ANTHROPIC_* in any letter case and carries one PATH', () => {
  expect(agentEnv({ Path: 'a', Anthropic_Base_Url: 'x' }, 'b', 'windows')).toEqual({
    DISABLE_AUTOUPDATER: '1',
    PATH: 'b'
  })
})

it('a stub claude printing "2.1.100 (Claude Code)" rejects with "claude 2.1.319 or newer is required"', async () => {
  stubCli('claude', '2.1.100 (Claude Code)')
  await expect(adapterCommand('claude', binDir, process.execPath, {})).rejects.toThrow(
    'claude 2.1.319 or newer is required'
  )
})

it('a stub codex printing "codex-cli 0.164.0" rejects with "codex 0.165.0 or newer is required"', async () => {
  stubCli('codex', 'codex-cli 0.164.0')
  await expect(adapterCommand('codex', binDir, process.execPath, {})).rejects.toThrow(
    'codex 0.165.0 or newer is required'
  )
})

it('the adapter runs as Node, but the CLI it starts never sees ELECTRON_RUN_AS_NODE', async () => {
  stubCli('codex', 'codex-cli 0.165.0')
  const { command, args, env } = await adapterCommand('codex', binDir, '/runner', {})
  expect(env['ELECTRON_RUN_AS_NODE']).toBe('1')
  const adapterFlags = args.slice(0, -1)
  expect(command).toBe('/runner')
  expect(adapterFlags).toHaveLength(1)
  const moduleUrl = adapterFlags[0].replace(/^--import=/, '')
  vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
  await import(/* @vite-ignore */ moduleUrl)
  expect(process.env['ELECTRON_RUN_AS_NODE']).toBeUndefined()
})

it('every policy maps to one mode per agent', () => {
  const expected = {
    claude: {
      ask: 'default',
      'accept-edits': 'acceptEdits',
      'approve-for-me': 'auto',
      full: 'bypassPermissions'
    },
    codex: {
      ask: 'read-only',
      'accept-edits': 'workspace-write',
      'approve-for-me': 'agent',
      full: 'permission-profile:moly-full-access'
    },
    grok: null
  }
  expect(MODE_FOR_POLICY).toEqual(expected)
})

it('confirmPolicy accepts the requested mode and the chosen policy fallback only', () => {
  expect(confirmPolicy('codex', 'approve-for-me', 'approve-for-me', 'agent')).toBe('approve-for-me')
  expect(confirmPolicy('codex', 'approve-for-me', 'approve-for-me', 'workspace-write')).toBeNull()
  expect(confirmPolicy('claude', 'approve-for-me', 'approve-for-me', 'auto')).toBe('approve-for-me')
  expect(confirmPolicy('claude', 'approve-for-me', 'approve-for-me', 'acceptEdits')).toBe(
    'accept-edits'
  )
  expect(confirmPolicy('claude', 'approve-for-me', 'accept-edits', 'acceptEdits')).toBe(
    'accept-edits'
  )
  for (const mode of ['bypassPermissions', 'plan', 'unknown', null])
    expect(confirmPolicy('claude', 'approve-for-me', 'approve-for-me', mode)).toBeNull()
  expect(confirmPolicy('claude', 'ask', 'ask', 'acceptEdits')).toBeNull()
  expect(confirmPolicy('claude', 'approve-for-me', 'accept-edits', 'auto')).toBeNull()
})
it('isAutoFallbackLine matches the exact agent text only', () => {
  for (const text of [CLAUDE_AUTO_FALLBACK_LINE, CLAUDE_AUTO_FALLBACK_LINE + ' ', 'hello'])
    expect(
      isAutoFallbackLine({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
    ).toBe(text === CLAUDE_AUTO_FALLBACK_LINE)
  expect(
    isAutoFallbackLine({
      sessionUpdate: 'user_message_chunk',
      content: { type: 'text', text: CLAUDE_AUTO_FALLBACK_LINE }
    })
  ).toBe(false)
})

it('narrowPlanExit keeps only the plan approval that sets default, and Deny', () => {
  expect(narrowPlanExit(CLAUDE_PLAN_EXIT_OPTIONS).map(({ optionId }) => optionId)).toEqual([
    'exit-plan-default',
    'reject'
  ])
  const bash = [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' as const }]
  expect(narrowPlanExit(bash)).toBe(bash)
})

it.each(['claude', 'codex'] as const)(
  'adapter resolves real %s past the shim and keeps PATH',
  async (kind) => {
    const shims = join(binDir, 'shims')
    mkdirSync(shims)
    writeFileSync(join(shims, kind), '', { mode: 0o755 })
    vi.stubEnv('MOLY_HOME', binDir)
    const real = stubCli(kind, kind === 'claude' ? '2.1.319' : '0.165.0')
    const path = `${shims}:${binDir}`
    const result = await adapterCommand(kind, path, process.execPath, {})
    expect(result.env[kind === 'claude' ? 'CLAUDE_CODE_EXECUTABLE' : 'MOLY_CODEX_EXECUTABLE']).toBe(
      real
    )
    expect(result.env.PATH).toBe(path)
  }
)

it('grok spawns the CLI itself with agent stdio; a 1.0.76 grok is refused as too old', async () => {
  const shims = join(binDir, 'shims')
  mkdirSync(shims)
  writeFileSync(join(shims, 'grok'), '', { mode: 0o755 })
  vi.stubEnv('MOLY_HOME', binDir)
  const real = stubCli('grok', 'grok 1.0.77')
  const path = `${shims}:${binDir}`
  const launch = await adapterCommand('grok', path, process.execPath, {
    GROK_HOME: '/accounts/grok/g1'
  })
  expect(launch).toEqual({
    command: real,
    args: ['agent', 'stdio'],
    env: { GROK_HOME: '/accounts/grok/g1', DISABLE_AUTOUPDATER: '1', PATH: path }
  })

  stubCli('grok', 'grok 1.0.76')
  await expect(adapterCommand('grok', path, process.execPath, {})).rejects.toThrow(
    'grok 1.0.77 or newer is required'
  )
})

it.each([undefined, '', '   '])('agentCommandOverride(%j) is null', (raw) => {
  expect(agentCommandOverride(raw)).toBeNull()
})

it.each([
  ['["node","/a b/fake.mjs"]', { command: 'node', args: ['/a b/fake.mjs'] }],
  [
    '["C:\\\\Program Files\\\\nodejs\\\\node.exe","D:\\\\Мої проєкти\\\\fake agent.mjs","--flag"]',
    {
      command: 'C:\\Program Files\\nodejs\\node.exe',
      args: ['D:\\Мої проєкти\\fake agent.mjs', '--flag']
    }
  ]
])('agentCommandOverride(%s) keeps every path byte-exact', (raw, expected) => {
  expect(agentCommandOverride(raw)).toEqual(expected)
})

it.each(['node /a/fake.mjs', '[]', '[""]', '["node", 3]', '{"command":"node"}'])(
  'agentCommandOverride(%s) throws instead of guessing',
  (raw) => {
    expect(() => agentCommandOverride(raw)).toThrow(t('errors.agentCommandOverride'))
  }
)
