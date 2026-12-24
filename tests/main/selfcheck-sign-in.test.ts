import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SELF_CHECKS, type CheckOutcome } from '../../src/main/selfcheck/checks'
import { defaultState } from '../../src/main/store'
import { FIXTURE_BIN } from '../fixtures/fake-cli'
import { LOGINS_WORK } from '../fixtures/cli-check'
import { pathOf } from '../fixtures/platform'

vi.mock('../../src/main/agents/shell-path', async (original) => ({
  ...(await original<typeof import('../../src/main/agents/shell-path')>()),
  resolveShellEnv: async () => ({ ...process.env })
}))
const started = vi.hoisted(() => ({
  runs: [] as { run: import('../../src/main/accounts/login').SignInRun; ended: boolean }[],
  ready: Promise.withResolvers<void>()
}))
vi.mock('../../src/main/accounts/login', async (original) => {
  const actual = await original<typeof import('../../src/main/accounts/login')>()
  return {
    ...actual,
    startSignIn: (...args: Parameters<typeof actual.startSignIn>) => {
      const run = actual.startSignIn(...args)
      const record = { run, ended: false }
      started.runs.push(record)
      void run.exit.then(() => {
        record.ended = true
      })
      started.ready.resolve()
      return run
    }
  }
})
let root: string
beforeEach(async () => {
  started.runs = []
  started.ready = Promise.withResolvers()
  root = await mkdtemp(join(tmpdir(), 'moly-signin-check-'))
})
afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})
function check(
  kind: 'github' | 'claude',
  signal?: AbortSignal,
  pathValue = pathOf(FIXTURE_BIN, process.env.PATH ?? '')
): Promise<CheckOutcome> {
  const item = SELF_CHECKS.find((check) => check.id === `sign-in-prompt-${kind}`)
  if (!item) throw new Error(`Missing sign-in-prompt-${kind} check`)
  return item.run({
    tmpRoot: root,
    pathValue,
    nodeRunner: process.execPath,
    ...LOGINS_WORK,
    state: defaultState,
    signal
  })
}
it.each([
  ['next-line', '', 'https://claude.ai/oauth/authorize?state=fake'],
  ['same-line', '1', 'https://claude.com/cai/oauth/authorize?state=fake']
])('reads the %s Claude prompt and removes its scratch folder', async (_form, sameLine, url) => {
  vi.stubEnv('STUB_LOGIN_SAME_LINE', sameLine)
  expect(await check('claude')).toEqual({
    state: 'passed',
    detail: 'claude: the sign-in prompt was read'
  })
  expect(started.runs).toHaveLength(1)
  expect(await started.runs[0]?.run.page).toEqual({ code: null, url })
  expect(started.runs[0]?.ended).toBe(true)
  expect(await readdir(root)).toEqual([])
})
it('reads the gh prompt', async () => {
  expect(await check('github')).toEqual({
    state: 'passed',
    detail: 'gh: the sign-in prompt was read'
  })
})
it('is skipped when the CLI is not installed', async () => {
  expect(await check('claude', undefined, root)).toEqual({
    state: 'skipped',
    detail: 'claude not installed'
  })
  expect(started.runs).toEqual([])
})
it('fails naming gh when its output has no prompt and cleans up', async () => {
  vi.stubEnv('STUB_LOGIN_OUTPUT', 'unreadable')
  vi.stubEnv('STUB_LOGIN_EXIT', '1')
  expect(await check('github')).toMatchObject({
    state: 'failed',
    detail: expect.stringContaining('gh: Moly could not read the sign-in from gh')
  })
  expect(await readdir(root)).toEqual([])
})
it('an already cancelled check starts nothing', async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(check('github', controller.signal)).rejects.toThrow()
  expect(await readdir(root)).toEqual([])
})

it.each(['timeout', 'cancel'] as const)(
  'stops a waiting prompt on %s and removes its folder',
  async (mode) => {
    vi.stubEnv('STUB_LOGIN_OUTPUT', 'unreadable')
    vi.useFakeTimers({ fakeNodeBuiltins: true })
    const controller = new AbortController()
    const result = check('github', controller.signal)
    const assertion =
      mode === 'cancel'
        ? expect(result).rejects.toThrow()
        : expect(result).resolves.toMatchObject({
            state: 'failed',
            detail: expect.stringContaining('gh: Moly could not read')
          })
    await started.ready.promise
    if (mode === 'cancel') controller.abort()
    else await vi.advanceTimersByTimeAsync(30000)
    await Promise.all(started.runs.map(({ run }) => run.exit))
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(0))
    await assertion
    expect(await readdir(root)).toEqual([])
  }
)
