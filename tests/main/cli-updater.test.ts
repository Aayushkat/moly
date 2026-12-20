import { mkdir, mkdtemp, readdir, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChannelRun, ChannelRunner } from '../../src/main/agents/channel-runner'
import type { CliCommand } from '../../src/main/agents/cli-command'
import { CliUpdater, type CliUpdaterDeps } from '../../src/main/agents/cli-updater'
import { takeUpdateLock } from '../../src/main/agents/cli-update-lock'
import { StateStore } from '../../src/main/store'
import { t } from '../../src/renderer/src/strings/t'

const DAY_MS = 24 * 60 * 60_000
const STALE_MS = 60_000
const LATEST = '2.1.352'

let root: string
let store: StateStore
let installed: string
let claude: CliCommand
const updaters: CliUpdater[] = []

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'moly-cli-updater-'))
  const cliFile = join(root, 'lib/node_modules/@anthropic-ai/claude-code/cli.js')
  await mkdir(join(cliFile, '..'), { recursive: true })
  await mkdir(join(root, 'bin'))
  await mkdir(join(root, 'locks'))
  await writeFile(cliFile, '')
  await symlink(cliFile, join(root, 'bin/claude'))
  claude = { command: join(root, 'bin/claude'), args: [] }
  store = new StateStore(join(root, 'state.json'))
  installed = '2.1.321'
})

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(updaters.splice(0).map((updater) => updater.dispose()))
  await store.flush()
  await rm(root, { recursive: true, force: true })
})

/** Plays npm: `view` answers LATEST; `install` moves the installed version there unless told to fail. */
type RunCall = Parameters<ChannelRunner['run']>

function fakeNpm(install: () => ChannelRun = () => ({ code: 0, stdout: '', stderr: '' })): {
  run: ReturnType<typeof vi.fn<ChannelRunner['run']>>
  runner: ChannelRunner
  installs: () => RunCall[]
} {
  const run = vi.fn<ChannelRunner['run']>(async (_cli, args) => {
    if (args[0] === 'view') return { code: 0, stdout: `${LATEST}\n`, stderr: '' }
    const end = install()
    if ('code' in end && end.code === 0) installed = LATEST
    return end
  })
  const runner: ChannelRunner = { run, dispose: vi.fn(async () => {}) }
  return { run, runner, installs: () => run.mock.calls.filter(([, args]) => args[0] === 'install') }
}

function updaterWith(
  runner: ChannelRunner,
  overrides: Partial<CliUpdaterDeps> = {}
): { updater: CliUpdater; deps: CliUpdaterDeps; turnEnd: () => void } {
  const turnEnds = new Set<() => void>()
  const deps: CliUpdaterDeps = {
    platform: 'mac',
    store,
    runner,
    shellEnv: async () => ({ PATH: '/bin', DISABLE_AUTOUPDATER: '1' }),
    findCli: async (bin) =>
      bin === 'claude' ? claude : bin === 'npm' ? { command: 'npm', args: [] } : null,
    readVersion: async () => installed,
    minimumVersion: () => '2.1.319',
    busy: () => false,
    holdStarts: vi.fn(),
    onTurnEnd: (handler) => {
      turnEnds.add(handler)
      return () => turnEnds.delete(handler)
    },
    refresh: vi.fn(async () => {}),
    releaseAtIdle: vi.fn(),
    lockFolder: join(root, 'locks'),
    publish: vi.fn(),
    ...overrides
  }
  const updater = new CliUpdater(deps)
  updaters.push(updater)
  return { updater, deps, turnEnd: () => turnEnds.forEach((handler) => handler()) }
}

it('updates an npm-installed CLI through npm while idle and moves its sessions at their next idle', async () => {
  const npm = fakeNpm()
  const { updater, deps } = updaterWith(npm.runner)

  await updater.start()

  expect(npm.installs()).toEqual([
    [
      { command: 'npm', args: [] },
      [
        'install',
        '-g',
        '--prefix',
        expect.stringMatching(/moly-cli-updater-/),
        '@anthropic-ai/claude-code@latest'
      ],
      { PATH: '/bin' }
    ]
  ])
  expect(store.get().cliUpdates.claude).toEqual({
    checkedAt: expect.any(String),
    latest: LATEST,
    updatedAt: expect.any(String),
    failure: null
  })
  expect(deps.holdStarts).toHaveBeenCalledWith('claude', expect.any(Promise), expect.any(Number))
  expect(deps.releaseAtIdle).toHaveBeenCalledWith('claude')
  expect(deps.refresh).toHaveBeenCalledWith('claude')
})

it('waits while a Claude session is mid-turn and updates at the next turn end that leaves none', async () => {
  const npm = fakeNpm()
  let busy = true
  const { updater, turnEnd } = updaterWith(npm.runner, { busy: () => busy })

  await updater.start()
  expect(npm.installs()).toEqual([])
  expect(store.get().cliUpdates.claude).toMatchObject({ latest: LATEST, updatedAt: null })

  turnEnd()
  expect(npm.installs()).toEqual([])
  busy = false
  turnEnd()
  await vi.waitFor(() => expect(store.get().cliUpdates.claude.updatedAt).not.toBeNull())
  expect(npm.installs()).toHaveLength(1)
  expect(installed).toBe(LATEST)
})

it('keeps the old version, records the reason and tries again the next day', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  let fail = true
  const stderr =
    'npm error code EACCES\nnpm error syscall mkdir\nnpm error path /opt/homebrew/lib/node_modules\n'
  const npm = fakeNpm(() =>
    fail ? { code: 243, stdout: '', stderr } : { code: 0, stdout: '', stderr: '' }
  )
  const { updater, deps } = updaterWith(npm.runner)

  await updater.start()
  expect(store.get().cliUpdates.claude.failure?.reason).toBe(
    t('cliUpdate.npmPermission', { folder: '/opt/homebrew/lib/node_modules' })
  )
  expect(installed).toBe('2.1.321')
  expect(deps.releaseAtIdle).not.toHaveBeenCalled()

  fail = false
  await vi.advanceTimersByTimeAsync(DAY_MS - 60 * 60_000)
  expect(npm.installs()).toHaveLength(1)
  // The tick at the full day can land a moment early; the hour after it is due.
  await vi.advanceTimersByTimeAsync(2 * 60 * 60_000)
  await vi.waitFor(() => expect(store.get().cliUpdates.claude.failure).toBeNull())
  expect(npm.installs()).toHaveLength(2)
  expect(installed).toBe(LATEST)
})

it('records a failure when the updated CLI is still below the minimum version', async () => {
  const npm = fakeNpm()
  const { updater, deps } = updaterWith(npm.runner, { minimumVersion: () => '9.0.0' })

  await updater.start()

  expect(store.get().cliUpdates.claude.failure?.reason).toBe(
    t('cliUpdate.belowMinimum', { version: LATEST, minimum: '9.0.0' })
  )
  expect(deps.releaseAtIdle).not.toHaveBeenCalled()
})

it('does nothing while the switch is off', async () => {
  store.update((draft) => {
    draft.settings.keepAgentsUpdated = false
  })
  const npm = fakeNpm()
  const { updater } = updaterWith(npm.runner)

  await updater.start()

  expect(npm.run).not.toHaveBeenCalled()
  expect(store.get().cliUpdates.claude.checkedAt).toBeNull()
})

it('leaves the update to another Moly run that holds the lock', async () => {
  const real = await realpath(claude.command)
  const held = await takeUpdateLock(join(root, 'locks'), real, STALE_MS)
  const npm = fakeNpm()
  const { updater } = updaterWith(npm.runner)

  await updater.start()

  expect(held).not.toBeNull()
  expect(npm.installs()).toEqual([])
  await held?.()
})

it('saves a done update as done when moving the sessions to it fails', async () => {
  const npm = fakeNpm()
  const { updater } = updaterWith(npm.runner, {
    refresh: vi.fn(async () => Promise.reject(new Error('read failed')))
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})

  await updater.start()

  expect(store.get().cliUpdates.claude).toMatchObject({
    updatedAt: expect.any(String),
    failure: null
  })
})

it('releases only its own lock', async () => {
  const folder = join(root, 'locks')
  const release = await takeUpdateLock(folder, '/cli', STALE_MS)
  const [lock = ''] = await readdir(folder)
  await writeFile(join(folder, lock), 'another run')
  await release?.()
  expect(await readdir(folder)).toEqual([lock])
})

it('takes over a lock left by a crash once it is older than the update deadline', async () => {
  const folder = join(root, 'locks')
  expect(await takeUpdateLock(folder, '/cli', STALE_MS)).not.toBeNull()
  expect(await takeUpdateLock(folder, '/cli', STALE_MS)).toBeNull()

  const old = (Date.now() - STALE_MS - 1000) / 1000
  const [lock = ''] = await readdir(folder)
  await utimes(join(folder, lock), old, old)

  expect(await takeUpdateLock(folder, '/cli', STALE_MS)).not.toBeNull()
})

it('checks now even when today was already checked, and reports the status', async () => {
  const npm = fakeNpm()
  installed = LATEST
  const { updater } = updaterWith(npm.runner)
  await updater.start()
  installed = '2.1.330'

  const status = await updater.checkNow()

  expect(npm.installs()).toHaveLength(1)
  expect(status.running).toEqual([])
  expect(status.updates.claude.updatedAt).not.toBeNull()
})

it('publishes the agents it is working on, then none', async () => {
  const npm = fakeNpm()
  const { updater, deps } = updaterWith(npm.runner)

  await updater.start()

  const published = vi.mocked(deps.publish).mock.calls.map(([status]) => status.running)
  expect(published[0]).toEqual(['claude'])
  expect(published.at(-1)).toEqual([])
})

it('does not update while its CLI is held, then updates at the next tick', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  const npm = fakeNpm()
  let held = true
  const { updater } = updaterWith(npm.runner, { busy: () => held })

  await updater.start()
  expect(npm.installs()).toEqual([])

  held = false
  await vi.advanceTimersByTimeAsync(60 * 60_000)
  await vi.waitFor(() => expect(store.get().cliUpdates.claude.updatedAt).not.toBeNull())
  expect(npm.installs()).toHaveLength(1)
})

it('refuses a check now while the switch is off', async () => {
  const npm = fakeNpm()
  store.update((draft) => {
    draft.settings.keepAgentsUpdated = false
  })
  const { updater } = updaterWith(npm.runner)

  await expect(updater.checkNow()).rejects.toThrow(t('cliUpdate.switchedOff'))
  expect(npm.run).not.toHaveBeenCalled()
})

it('runs a forced check after one already running, never joining it', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  const npm = fakeNpm()
  installed = LATEST
  const { updater } = updaterWith(npm.runner)
  await updater.start()
  installed = '2.1.330'
  await vi.advanceTimersByTimeAsync(24 * 60 * 60_000)

  await updater.checkNow()

  expect(npm.installs()).toHaveLength(1)
})

it('publishes nothing on a tick with no check due', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  const npm = fakeNpm()
  installed = LATEST
  const { updater, deps } = updaterWith(npm.runner)
  await updater.start()
  vi.mocked(deps.publish).mockClear()

  await vi.advanceTimersByTimeAsync(60 * 60_000)

  expect(deps.publish).not.toHaveBeenCalled()
})
