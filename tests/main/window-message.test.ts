import { mkdtemp, mkdir, readdir, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, win32 } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sendWindowMessage } from '../../src/main/limits/window-message'
import type { AiAccount } from '../../src/shared/types'
import type { CliCommand } from '../../src/main/agents/cli-command'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, mkdir: vi.fn(actual.mkdir) }
})

let root: string
let account: AiAccount
const run =
  vi.fn<
    (
      cli: CliCommand,
      args: string[],
      options: { cwd: string; env: NodeJS.ProcessEnv; signal: AbortSignal }
    ) => Promise<void>
  >()
const signal = new AbortController().signal
const readToken = vi.fn(async () => 'fake-oauth-token')
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'window-message-test-'))
  const configDir = join(root, 'account')
  await mkdir(configDir)
  account = { id: 'a', vendor: 'claude', label: 'A', configDir, email: null, createdAt: '' }
  run.mockReset().mockResolvedValue(undefined)
})
afterEach(async () => {
  vi.mocked(mkdir).mockReset()
  await rm(root, { recursive: true, force: true })
})
it('Claude uses haiku with no tools, no persistence and no auto-discovered operator instructions', async () => {
  await sendWindowMessage(account, {
    cli: { command: '/fake/claude', args: [] },
    pathValue: '/fake',
    signal,
    run,
    readToken,
    tempRoot: root,
    platform: 'mac'
  })
  const [, args, options] = run.mock.calls[0]
  expect(Object.keys(options.env).sort()).toEqual([
    'CLAUDE_CODE_OAUTH_TOKEN',
    'CLAUDE_CONFIG_DIR',
    'DISABLE_AUTOUPDATER',
    'HOME',
    'PATH',
    'TMPDIR'
  ])
  expect(args).toEqual(
    expect.arrayContaining([
      '--setting-sources',
      '--model',
      'haiku',
      '--tools',
      '',
      '--no-session-persistence'
    ])
  )
  expect(options.env.DISABLE_AUTOUPDATER).toBe('1')
  expect(options.env.CLAUDE_CONFIG_DIR).not.toBe(account.configDir)
  expect(options.env.CLAUDE_CODE_OAUTH_TOKEN).toBe('fake-oauth-token')
  expect(readToken).toHaveBeenCalledWith(account.configDir, undefined, signal)
  await expect(stat(options.cwd)).rejects.toMatchObject({ code: 'ENOENT' })
})
it('removes the throwaway home after failure and never returns or logs the reply', async () => {
  run.mockRejectedValueOnce(new Error('fake failure'))
  await expect(
    sendWindowMessage(account, {
      cli: { command: '/fake/claude', args: [] },
      pathValue: '/fake',
      signal,
      run,
      readToken,
      tempRoot: root
    })
  ).rejects.toThrow()
  expect(await readdir(root)).toEqual(['account'])
})

it('on Windows moves the whole profile into the throwaway home and its temp root', async () => {
  const made: string[] = []
  vi.mocked(mkdir).mockImplementation(async (folder) => {
    made.push(String(folder))
    return undefined
  })
  await sendWindowMessage(account, {
    cli: { command: 'C:\\fake\\claude.exe', args: [] },
    pathValue: 'C:\\fake',
    signal,
    run,
    readToken,
    tempRoot: root,
    platform: 'windows'
  })
  const { env } = run.mock.calls[0][2]
  const throwaway = env.TEMP ?? ''
  expect(dirname(throwaway)).toBe(root)
  const home = win32.normalize(join(throwaway, 'home'))
  expect(env).toMatchObject({
    HOME: home,
    USERPROFILE: home,
    APPDATA: `${home}\\AppData\\Roaming`,
    TMP: throwaway
  })
  expect(env).not.toHaveProperty('TMPDIR')
  expect(made).toEqual(expect.arrayContaining([env.APPDATA, env.LOCALAPPDATA]))
})
