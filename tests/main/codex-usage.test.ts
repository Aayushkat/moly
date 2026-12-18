import { ChildProcess, spawn } from 'node:child_process'
import { PassThrough } from 'node:stream'
import {
  ProcessGroupTerminationError,
  terminateProcessGroup
} from '../../src/main/agents/process-group'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openCodexAppServer } from '../../src/main/codex/app-server-rpc'
import { codexWindows, readCodexUsage } from '../../src/main/limits/codex-usage'
import { t } from '../../src/renderer/src/strings/t'
import { waitForProcessGone } from '../fixtures/process-state'
import { STUB_BIN } from '../fixtures/fake-cli'
import { pathOf } from '../fixtures/platform'

vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>()
  return { ...actual, spawn: vi.fn(actual.spawn) }
})
vi.mock('../../src/main/agents/process-group', async (original) => {
  const actual = await original<typeof import('../../src/main/agents/process-group')>()
  return { ...actual, terminateProcessGroup: vi.fn(actual.terminateProcessGroup) }
})

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'usage-'))
})
afterEach(async () => {
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  await rm(dir, { recursive: true, force: true })
})
const pathValue = pathOf(STUB_BIN, dirname(process.execPath))
const window = (
  mins: number,
  usedPercent = 41
): { windowDurationMins: number; usedPercent: number; resetsAt: number } => ({
  windowDurationMins: mins,
  usedPercent,
  resetsAt: 1762617600
})
const read = (
  overrides: Partial<Parameters<typeof readCodexUsage>[1]> = {}
): ReturnType<typeof readCodexUsage> =>
  readCodexUsage(
    { id: 'a', vendor: 'codex', configDir: dir },
    { codex: { command: 'codex', args: [] }, cwd: dir, pathValue, appVersion: '1', ...overrides }
  )
const marker = async (): Promise<{
  pid: number
  args: string[]
  env: { hasOpenAiKey: boolean; hasCodexKey: boolean; CODEX_HOME: string }
}> => JSON.parse(await readFile(join(dir, 'probe-ran'), 'utf8'))

it.each([false, true])(
  'classifies windows by duration, swapped=%s, and closes the probe',
  async (swapped) => {
    vi.stubEnv('OPENAI_API_KEY', 'synthetic-openai')
    vi.stubEnv('CODEX_API_KEY', 'synthetic-codex')
    await writeFile(
      join(dir, 'fake-limits.json'),
      JSON.stringify({
        rateLimits: {
          primary: window(swapped ? 10080 : 300),
          secondary: window(swapped ? 300 : 10080, 12)
        }
      })
    )
    expect(await read()).toEqual({
      ok: true,
      fiveHour: { usedPct: swapped ? 12 : 41, resetsAt: new Date(1762617600000).toISOString() },
      weekly: { usedPct: swapped ? 41 : 12, resetsAt: new Date(1762617600000).toISOString() }
    })
    const probe = await marker()
    expect(probe.args).toEqual([
      '-c',
      'approval_policy=never',
      '-c',
      'features.plugins=false',
      '-s',
      'read-only',
      '-a',
      'never',
      'app-server'
    ])
    expect(probe.env.hasOpenAiKey).toBe(false)
    expect(probe.env.hasCodexKey).toBe(false)
    expect(probe.env.CODEX_HOME).toBe(dir)
    await waitForProcessGone(probe.pid)
  }
)

it('maps sign-in errors to unauthorized and closes', async () => {
  await writeFile(
    join(dir, 'fake-limits.json'),
    JSON.stringify({ error: 'token refresh failed, please sign in' })
  )
  expect(await read()).toMatchObject({ kind: 'unauthorized' })
  await waitForProcessGone((await marker()).pid)
})

it('times out hung initialization and leaves no process', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const child = new ChildProcess()
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  child.stdin = stdin
  child.stdout = stdout
  const pid = 12345
  Object.defineProperty(child, 'pid', { value: pid })
  const initialized = Promise.withResolvers<void>()
  stdin.on('data', () => initialized.resolve())
  vi.mocked(spawn).mockReturnValueOnce(child)
  vi.mocked(terminateProcessGroup).mockResolvedValueOnce(undefined)
  const result = read({ open: (o) => openCodexAppServer({ ...o, initTimeoutMs: 200 }) })
  await initialized.promise
  await vi.advanceTimersByTimeAsync(200)
  expect(await result).toMatchObject({
    kind: 'probeTimeout',
    message: t('errors.usage.probeTimeout')
  })
  expect(terminateProcessGroup).toHaveBeenCalledExactlyOnceWith(pid)
  expect(stdin.destroyed).toBe(true)
  expect(stdout.destroyed).toBe(true)
  expect(child.listenerCount('exit')).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})

it('times out a hung limits request and closes the initialized probe', async () => {
  vi.stubEnv('FAKE_HANG_READ', '1')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const result = await read({
    open: async (o) => {
      const rpc = await openCodexAppServer(o)
      return {
        request: <T>(method: string, params?: unknown) => {
          const pending = rpc.request<T>(method, params, 50)
          void vi.advanceTimersByTimeAsync(50)
          return pending
        },
        close: () => rpc.close()
      }
    }
  })
  expect(result).toMatchObject({ kind: 'probeTimeout' })
  await waitForProcessGone((await marker()).pid)
})

it.each([299, 301])('accepts duration tolerance %s and ignores unrelated windows', (mins) => {
  expect(codexWindows({ primary: window(mins), secondary: window(60) })).toEqual({
    fiveHour: { usedPct: 41, resetsAt: new Date(1762617600000).toISOString() },
    weekly: null
  })
})

it('returns a safe error when the executable does not exist', async () => {
  expect(await read({ codex: { command: join(dir, 'missing'), args: [] } })).toMatchObject({
    kind: 'codexMissing',
    message: t('errors.usage.codexMissing')
  })
})

it.each([
  ['initialize', false],
  ['account/rateLimits/read', false],
  ['initialize', true],
  ['account/rateLimits/read', true]
] as const)('abort during %s waits for process cleanup (kill fails=%s)', async (method, fails) => {
  const child = new ChildProcess()
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  child.stdin = stdin
  child.stdout = stdout
  Object.defineProperty(child, 'pid', { value: 12345 })
  const reached = Promise.withResolvers<void>()
  stdin.on('data', (data) => {
    const request = JSON.parse(String(data))
    if (request.method === method) reached.resolve()
    else if (request.id) stdout.write(JSON.stringify({ id: request.id, result: {} }) + '\n')
  })
  vi.mocked(spawn).mockReturnValueOnce(child)
  const killed = Promise.withResolvers<void>()
  vi.mocked(terminateProcessGroup).mockReturnValueOnce(killed.promise)
  const controller = new AbortController()
  const done = vi.fn()
  const error = new ProcessGroupTerminationError('still alive')
  const reading = read({ signal: controller.signal }).then(done)
  const outcome = fails ? expect(reading).rejects.toBe(error) : reading
  await reached.promise
  controller.abort()
  await Promise.resolve()
  expect(terminateProcessGroup).toHaveBeenCalledWith(12345)
  expect(done).not.toHaveBeenCalled()
  if (fails) killed.reject(error)
  else killed.resolve()
  await outcome
  expect(stdin.destroyed).toBe(true)
  expect(stdout.destroyed).toBe(true)
})
