import { randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import {
  deleteKeychainItem,
  readKeychainItem,
  setSecurityRunner
} from '../../src/main/secrets/mac-keychain'
import {
  claudeKeychainServices,
  fileClaudeCredentials,
  keychainClaudeCredentials,
  setClaudeCredentials
} from '../../src/main/secrets/claude-credentials'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accountDir } from '../../src/main/accounts/folders'
import { AccountService, type AccountServiceDeps } from '../../src/main/accounts/account-service'
import { t } from '../../src/renderer/src/strings/t'
import { startSignIn, type SignInRun } from '../../src/main/accounts/login'
import type { SignInPage, SignInExit } from '../../src/main/accounts/sign-in'
import { readPendingSignIn, writePendingSignIn } from '../../src/main/accounts/pending-sign-ins'
import { StateStore } from '../../src/main/store'
import type { AccountHealth, MolyEvent } from '../../src/shared/types'
import { FIXTURE_BIN } from '../fixtures/fake-cli'
import { pathOf } from '../fixtures/platform'

vi.mock('electron', () => ({ app: { getPath: () => '/app/data' } }))

type Cli = typeof import('../../src/main/accounts/cli')
const cli = vi.hoisted(() => ({
  claudeStatus: vi.fn<Cli['claudeStatus']>(),
  codexStatus: vi.fn<Cli['codexStatus']>(),
  ghStatus: vi.fn<Cli['ghStatus']>()
}))
vi.mock('../../src/main/accounts/cli', async (importOriginal) => ({
  ...(await importOriginal<Cli>()),
  ...cli
}))

const folderRemoval = vi.hoisted(() => ({ failure: null as Error | null }))
const provisioning = vi.hoisted(() => ({ onProvisioned: null as (() => void) | null }))
vi.mock('../../src/main/accounts/folders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/accounts/folders')>()
  return {
    ...actual,
    provisionClaudeDir: async (...args: Parameters<typeof actual.provisionClaudeDir>) => {
      const report = await actual.provisionClaudeDir(...args)
      provisioning.onProvisioned?.()
      return report
    },
    removeUnusedAccountDir: async (dir: string) => {
      if (folderRemoval.failure) throw folderRemoval.failure
      await actual.removeUnusedAccountDir(dir)
    }
  }
})

type LoginEvent = Extract<MolyEvent, { type: 'login-status' }>

const AT = '2026-11-08T12:00:00.000Z'
const PROBE_RETRY_MS = 1000
const TIMEOUT_MS = 5000

let sandbox: string
let claudeBase: string
let accountsRoot: string
let store: StateStore
let events: MolyEvent[]
let page: PromiseWithResolvers<SignInPage | null>
let exit: PromiseWithResolvers<SignInExit>
let hidden: SignInRun
let launch = vi.fn<(...args: unknown[]) => void>()
const success = { code: 0, signal: null, tails: { stdout: '', stderr: '' } } satisfies SignInExit
const prompt = { url: 'https://github.com/login/device', code: 'ABCD-1234' }
const claudePage = { url: 'https://claude.com/cai/oauth/authorize?state=fake', code: null }
let finished: PromiseWithResolvers<LoginEvent>
let security = vi.fn()
let inUse: (accountId: string) => boolean

function holdNextClaudeStatus(): {
  started: Promise<void>
  release: (status: Awaited<ReturnType<Cli['claudeStatus']>>) => void
} {
  const started = Promise.withResolvers<void>()
  const probe = Promise.withResolvers<Awaited<ReturnType<Cli['claudeStatus']>>>()
  const otherwise = cli.claudeStatus.getMockImplementation()
  let held = false
  // The default login is checked alongside the accounts; only an account's own check is held.
  cli.claudeStatus.mockImplementation(async (...args) => {
    if (held || args[1] === null) return otherwise ? otherwise(...args) : probe.promise
    held = true
    started.resolve()
    return probe.promise
  })
  return { started: started.promise, release: probe.resolve }
}

function accountsOnly(health: AccountHealth[]): AccountHealth[] {
  return health.filter(({ id }) => !id.startsWith('default:'))
}

function newService(overrides: Partial<AccountServiceDeps> = {}): AccountService {
  return new AccountService({
    store,
    emit: (event) => {
      events.push(event)
      if (event.type === 'login-status' && event.status !== 'waiting') finished.resolve(event)
    },
    // The stubs are node scripts: PATH has to reach node.
    pathValue: async () => pathOf(FIXTURE_BIN, process.env['PATH'] ?? ''),
    isInUse: (accountId) => inUse(accountId),
    forgetLimitHistory: vi.fn(),
    shellEnv: async () => ({
      PATH: '/shell',
      HTTPS_PROXY: 'https://proxy.test',
      GH_TOKEN: 'fake',
      CLAUDE_CODE_OAUTH_REFRESH_TOKEN: 'fake',
      CODEX_ACCESS_TOKEN: 'fake'
    }),
    openUrl: vi.fn(async () => {}),
    copyText: vi.fn(),
    startSignIn: (...args) => {
      launch(...args)
      return hidden
    },
    probeRetryMs: PROBE_RETRY_MS,
    timeoutMs: TIMEOUT_MS,
    ...overrides
  })
}

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false
  )
}

async function onlyFolder(kind: 'claude' | 'codex' | 'grok' | 'github'): Promise<string> {
  const [id, ...others] = await readdir(join(accountsRoot, kind))
  expect(others).toEqual([])
  return join(accountsRoot, kind, id)
}

async function seedClaude(id: string, email: string | null, label = 'Work'): Promise<string> {
  const dir = accountDir('claude', id)
  await mkdir(dir, { recursive: true })
  store.update((draft) => {
    draft.aiAccounts.push({ id, vendor: 'claude', label, configDir: dir, email, createdAt: AT })
  })
  return dir
}

async function seedGithub(id: string, login: string): Promise<string> {
  const dir = accountDir('github', id)
  await mkdir(dir, { recursive: true })
  store.update((draft) => {
    draft.githubAccounts.push({ id, login, ghConfigDir: dir, createdAt: AT })
  })
  return dir
}

function hostsOf(login: string, state: string, error?: string): string {
  return JSON.stringify({
    hosts: { 'github.com': [{ state, active: true, host: 'github.com', login, error }] }
  })
}

async function useStubClis(): Promise<void> {
  const actual = await vi.importActual<Cli>('../../src/main/accounts/cli')
  cli.claudeStatus.mockImplementation(actual.claudeStatus)
  cli.codexStatus.mockImplementation(actual.codexStatus)
  cli.ghStatus.mockImplementation(actual.ghStatus)
}

beforeEach(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'moly-accounts-'))
  claudeBase = join(sandbox, 'home', '.claude')
  accountsRoot = join(sandbox, 'accounts')
  await mkdir(join(claudeBase, 'skills', 's'), { recursive: true })
  await writeFile(join(claudeBase, 'skills', 's', 'SKILL.md'), 'skill')
  await mkdir(join(sandbox, 'home', '.codex'), { recursive: true })
  await writeFile(join(sandbox, 'home', '.codex', 'config.toml'), 'model = "gpt-test"\n')
  vi.stubEnv('MOLY_ACCOUNTS_ROOT', accountsRoot)
  vi.stubEnv('MOLY_CLAUDE_BASE', claudeBase)
  vi.stubEnv('MOLY_CODEX_BASE', join(sandbox, 'home', '.codex'))
  vi.stubEnv('MOLY_USER_DATA', join(sandbox, 'userData'))
  store = new StateStore(join(sandbox, 'state.json'))
  events = []
  page = Promise.withResolvers()
  exit = Promise.withResolvers()
  hidden = {
    page: page.promise,
    exit: exit.promise,
    writeLine: vi.fn(async () => {}),
    stop: vi.fn(async () => {
      exit.resolve(success)
    })
  }
  launch = vi.fn()
  finished = Promise.withResolvers<LoginEvent>()
  inUse = () => false
  security = vi.fn(async () => ({ code: 0, stdout: '', stderr: '' }))
  setSecurityRunner(security)
  setClaudeCredentials(
    keychainClaudeCredentials({ read: readKeychainItem, remove: deleteKeychainItem })
  )
  folderRemoval.failure = null
  provisioning.onProvisioned = null
  Object.values(cli).forEach((status) => status.mockReset())
})

afterEach(async () => {
  setClaudeCredentials(null)
  setSecurityRunner(null)
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await store.flush().catch(() => undefined)
  await rm(sandbox, { recursive: true, force: true })
})

function publishedHealth(id: string): AccountHealth | undefined {
  return events
    .findLast((event) => event.type === 'accounts-health')
    ?.health.find((entry) => entry.id === id)
}

describe('remove', () => {
  it('deletes only the removed Claude folder credentials and preserves the account on failure', async () => {
    const dir = await seedClaude('c1', null)
    const other = await seedClaude('c2', null)
    security.mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'private detail' })
    await expect(newService().remove('claude', 'c1')).rejects.toThrow(
      'Could not delete this account’s credentials from Keychain'
    )
    expect(store.get().aiAccounts).toHaveLength(2)
    expect(await exists(dir)).toBe(true)
    const services = await claudeKeychainServices(dir)
    await newService().remove('claude', 'c1')
    expect(security.mock.calls.slice(1)).toEqual(
      services.map((service) => [
        ['delete-generic-password', '-s', service, '-a', userInfo().username]
      ])
    )
    expect(await exists(dir)).toBe(false)
    expect(await exists(other)).toBe(true)
  })

  it('with the file store, deletes the sign-in file before the account leaves the state; a failed delete keeps it', async () => {
    const dir = await seedClaude('c1', null)
    const other = await seedClaude('c2', null)
    for (const folder of [dir, other]) await writeFile(join(folder, '.credentials.json'), '{}')
    const file = fileClaudeCredentials(join(sandbox, 'default'))
    const removeCalls: { configDir: string; accounts: string[] }[] = []
    let fail = true
    setClaudeCredentials({
      read: file.read,
      remove: async (configDir) => {
        removeCalls.push({
          configDir,
          accounts: store.get().aiAccounts.map((account) => account.id)
        })
        if (fail) throw new Error(t('errors.accountCredentialsRemoveFailed'))
        await file.remove(configDir)
      }
    })

    await expect(newService().remove('claude', 'c1')).rejects.toThrow(
      t('errors.accountCredentialsRemoveFailed')
    )
    expect(store.get().aiAccounts.map((account) => account.id)).toEqual(['c1', 'c2'])
    fail = false
    await newService().remove('claude', 'c1')

    const before = { configDir: dir, accounts: ['c1', 'c2'] }
    expect(removeCalls).toEqual([before, before])
    expect(await exists(dir)).toBe(false)
    expect(await readFile(join(other, '.credentials.json'), 'utf8')).toBe('{}')
  })

  it('refuses while in use; otherwise drops the id from spaces and overrides and deletes the folder', async () => {
    const claudeDir = await seedClaude('c1', null)
    const githubDir = await seedGithub('g1', 'octo')
    store.update((draft) => {
      const [space] = draft.spaces
      space.identity.claudeAccountIds = ['c1', 'c2']
      space.identity.githubAccountId = 'g1'
      draft.projects.push({
        id: 'p1',
        spaceId: space.id,
        name: 'p',
        slug: 'p',
        repoPath: '/repo',
        secrets: [],
        overrides: { claudeAccountIds: ['c1'], githubAccountId: 'g1' }
      })
    })
    const service = newService()
    inUse = (accountId) => accountId === 'c1'

    await expect(service.remove('claude', 'c1')).rejects.toThrow(
      'Account is in use by a running session'
    )
    expect(store.get().aiAccounts).toHaveLength(1)

    expect(await exists(claudeDir)).toBe(true)
    inUse = () => false
    await service.remove('claude', 'c1')
    const state = await service.remove('github', 'g1')

    expect(state.aiAccounts).toEqual([])
    expect(state.githubAccounts).toEqual([])
    expect(state.spaces[0].identity).toMatchObject({
      claudeAccountIds: ['c2'],
      githubAccountId: null
    })
    expect(state.projects[0].overrides).toEqual({ claudeAccountIds: [], githubAccountId: null })
    expect(await exists(claudeDir)).toBe(false)
    expect(await exists(githubDir)).toBe(false)
  })

  it('accepts missing Claude credentials and never deletes credentials for other vendors', async () => {
    const dir = await seedClaude('c1', null)
    await seedGithub('g1', 'octo')
    const services = await claudeKeychainServices(dir)
    security.mockResolvedValue({ code: 44, stdout: '', stderr: '' })
    await newService().remove('claude', 'c1')
    await newService().remove('github', 'g1')
    expect(security).toHaveBeenCalledTimes(services.length)
  })

  it('rejects an account it does not know', async () => {
    await expect(newService().remove('claude', 'nope')).rejects.toThrow('Unknown account nope')
  })

  it('forgets the limit history of a removed account only after the state is saved', async () => {
    await seedClaude('c1', null)
    const order: string[] = []
    vi.spyOn(store, 'flush').mockImplementation(async () => {
      order.push('saved')
    })
    await newService({ forgetLimitHistory: (id) => order.push(`forgot ${id}`) }).remove(
      'claude',
      'c1'
    )
    expect(order).toEqual(['saved', 'forgot c1'])
  })

  it('keeps the limit history when the account is unknown', async () => {
    const forgetLimitHistory = vi.fn()
    await expect(newService({ forgetLimitHistory }).remove('claude', 'nope')).rejects.toThrow()
    expect(forgetLimitHistory).not.toHaveBeenCalled()
  })

  it('logs only unowned account folder paths at startup and preserves them', async () => {
    await seedClaude('owned', null)
    await seedGithub('github-owned', 'octo')
    const orphan = accountDir('claude', 'orphan')
    await mkdir(orphan, { recursive: true })
    await writeFile(join(orphan, 'credentials'), 'private contents')
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await newService().logUnownedFolders()
    expect(log.mock.calls).toEqual([['Account folder has no owner: ' + orphan]])
    expect(await readFile(join(orphan, 'credentials'), 'utf8')).toBe('private contents')
  })

  it('removes the account and reports a folder it could not delete', async () => {
    const dir = await seedClaude('c1', null)
    folderRemoval.failure = new Error('removal denied')
    await expect(newService().remove('claude', 'c1')).rejects.toThrow(
      t('errors.accountFolderRemoveFailed', { reason: 'removal denied' })
    )
    expect(store.get().aiAccounts).toEqual([])
    expect(await exists(dir)).toBe(true)
  })
  it('keeps the account folder when the state without the account cannot be saved', async () => {
    const dir = await seedClaude('c1', null)
    await store.flush()
    await mkdir(join(sandbox, 'state.json.tmp'))
    await expect(newService().remove('claude', 'c1')).rejects.toThrow(
      t('errors.stateSaveFailed', { path: join(sandbox, 'state.json'), code: 'EISDIR' })
    )
    expect(await exists(dir)).toBe(true)
    await rm(join(sandbox, 'state.json.tmp'), { recursive: true })
  })
})

describe('a sign-in a crash left behind', () => {
  it('is recorded before the sign-in starts and forgotten when it ends', async () => {
    let before: unknown
    const service = newService({
      startSignIn: (...args) => {
        launch(...args)
        before = readPendingSignIn()
        return hidden
      }
    })
    await service.startLogin('codex', {})
    const dir = launch.mock.calls[0][2] as string
    expect(await before).toEqual({ kind: 'codex', dir, isNew: true, pid: null })
    await service.cancelActiveLogin()
    expect(await readPendingSignIn()).toBeNull()
  })

  it('gets the pid of the started sign-in in its record', async () => {
    hidden = { ...hidden, pid: 4242 }
    const service = newService()
    await service.startLogin('codex', {})
    try {
      await vi.waitFor(async () =>
        expect(await readPendingSignIn()).toMatchObject({ kind: 'codex', pid: 4242 })
      )
    } finally {
      await service.cancelActiveLogin()
    }
  })

  it('keeps the record when the sign-in could not be stopped', async () => {
    hidden.stop = vi.fn(async () => {
      throw new Error('stuck')
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const service = newService()
    await service.startLogin('codex', {})
    await service.cancelActiveLogin()
    expect(await readPendingSignIn()).toMatchObject({ kind: 'codex', isNew: true })
  })

  it('is cleaned up on the next launch: only the recorded unregistered folder goes', async () => {
    const orphan = accountDir('codex', 'crashed')
    const other = accountDir('codex', 'not-ours')
    await mkdir(orphan, { recursive: true })
    await mkdir(other, { recursive: true })
    await writePendingSignIn({ kind: 'codex', dir: orphan, isNew: true, pid: null })
    await newService().recoverSignIn()
    expect(await exists(orphan)).toBe(false)
    expect(await exists(other)).toBe(true)
    expect(await readPendingSignIn()).toBeNull()
  })

  it('never removes a folder that is registered', async () => {
    const dir = await seedClaude('c1', null)
    await writePendingSignIn({ kind: 'claude', dir, isNew: true, pid: null })
    await newService().recoverSignIn()
    expect(await exists(dir)).toBe(true)
  })
})

describe('checkHealth', () => {
  beforeEach(useStubClis)

  it('does not restore an account removed while a health check is in flight', async () => {
    await seedClaude('c1', null)
    const { started, release } = holdNextClaudeStatus()
    const service = newService()
    const checking = service.checkHealth()
    await started

    await service.remove('claude', 'c1')
    release({ loggedIn: false, email: null })
    await checking

    expect(publishedHealth('c1')).toBeUndefined()
    const last = events.at(-1)
    expect(last?.type === 'accounts-health' && accountsOnly(last.health)).toEqual([])
  })

  it('reports folder-missing for a deleted folder and signed-out for a gh entry in state "error"', async () => {
    const goneDir = await seedClaude('c-gone', null, 'Gone')
    await rm(goneDir, { recursive: true })
    const okDir = await seedClaude('c-ok', 'a@x.test', 'Fine')
    await writeFile(join(okDir, '.stub-status.json'), '{"loggedIn":true,"email":"a@x.test"}')
    const outDir = await seedClaude('c-out', null, 'Out')
    expect(await exists(outDir)).toBe(true)
    const codexDir = accountDir('codex', 'x1')
    await mkdir(codexDir, { recursive: true })
    store.update((draft) => {
      draft.aiAccounts.push({
        id: 'x1',
        vendor: 'codex',
        label: 'Codex',
        configDir: codexDir,
        email: null,
        createdAt: AT
      })
    })
    const ghDir = await seedGithub('g-bad', 'octo')
    await writeFile(
      join(ghDir, '.stub-hosts.json'),
      hostsOf('octo', 'error', 'The token in keyring is invalid')
    )
    const service = newService()

    const health = await service.checkHealth()

    expect(
      accountsOnly(health).map(({ kind, id, state, detail }) => ({ kind, id, state, detail }))
    ).toEqual([
      { kind: 'claude', id: 'c-gone', state: 'folder-missing', detail: goneDir },
      { kind: 'claude', id: 'c-ok', state: 'ok', detail: null },
      { kind: 'claude', id: 'c-out', state: 'signed-out', detail: null },
      { kind: 'codex', id: 'x1', state: 'signed-out', detail: null },
      {
        kind: 'github',
        id: 'g-bad',
        state: 'signed-out',
        detail: 'The token in keyring is invalid'
      }
    ])
    expect(events.at(-1)).toEqual({ type: 'accounts-health', health })
    expect(publishedHealth('g-bad')).toEqual(health[4])
  })

  it('stops the status CLIs of a running check on quit and publishes nothing from it', async () => {
    await seedClaude('c1', null)
    const started = Promise.withResolvers<void>()
    cli.claudeStatus.mockImplementation((_bin, dir, _env, signal) => {
      if (dir !== null) started.resolve()
      return new Promise((_resolve, reject) =>
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
      )
    })
    cli.codexStatus.mockResolvedValue({ loggedIn: false })
    const service = newService()
    const checking = service.checkHealth()
    await started.promise

    await service.stopHealthChecks()

    expect(cli.claudeStatus.mock.calls.every(([, , , signal]) => signal?.aborted)).toBe(true)
    expect(accountsOnly(await checking)).toMatchObject([{ id: 'c1', state: 'unknown' }])
    expect(events.filter(({ type }) => type === 'accounts-health')).toEqual([])
    const calls = cli.claudeStatus.mock.calls.length
    await service.checkHealth()
    expect(cli.claudeStatus.mock.calls.length).toBe(calls)
  })

  it('shares one running check between callers', async () => {
    await seedClaude('c1', null)
    const { started, release } = holdNextClaudeStatus()
    const service = newService()
    const first = service.checkHealth()
    await started
    const second = service.checkHealth()
    release({ loggedIn: true, email: null })

    expect(await second).toEqual(await first)
    const accountChecks = (): number =>
      cli.claudeStatus.mock.calls.filter(([, dir]) => dir !== null).length
    expect(accountChecks()).toBe(1)
    await service.checkHealth()
    expect(accountChecks()).toBe(2)
  })

  it('remembers when an account was first found signed out and tells when it signs in again', async () => {
    const dir = await seedClaude('c1', null)
    const signedInAgain = vi.fn()
    const service = newService({ signedInAgain })
    const signedOut = JSON.stringify({ loggedIn: false, email: null })
    await writeFile(join(dir, '.stub-status.json'), signedOut)

    const [first] = await service.checkHealth()
    expect(service.needsSignIn('c1')).toBe(true)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 })
    const [second] = await service.checkHealth()
    expect(second.signedOutSince).toBe(first.checkedAt)
    expect(signedInAgain).not.toHaveBeenCalled()

    await writeFile(join(dir, '.stub-status.json'), '{"loggedIn":true,"email":null}')
    const [third] = await service.checkHealth()
    expect(third.signedOutSince).toBeUndefined()
    expect(service.needsSignIn('c1')).toBe(false)
    expect(signedInAgain).toHaveBeenCalledExactlyOnceWith('c1', 'check')
    vi.useRealTimers()
  })

  it('marks an added account and the default Claude login as needing sign-in at once, keeping the first time', async () => {
    const dir = await seedClaude('c1', null)
    await writeFile(join(dir, '.stub-status.json'), '{"loggedIn":true,"email":null}')
    const signedInAgain = vi.fn()
    const service = newService({ signedInAgain })
    await service.checkHealth()
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 })

    service.markNeedsSignIn('c1')
    service.markNeedsSignIn('default:claude')
    service.markNeedsSignIn('default:codex')
    const marked = publishedHealth('c1')
    expect(marked).toMatchObject({ kind: 'claude', state: 'signed-out', detail: null })
    expect(marked?.signedOutSince).toBe(marked?.checkedAt)
    expect(publishedHealth('default:claude')).toMatchObject({
      kind: 'claude',
      state: 'signed-out'
    })
    expect(publishedHealth('default:codex')).toMatchObject({ kind: 'codex', state: 'signed-out' })
    expect(service.needsSignIn('c1')).toBe(true)

    vi.setSystemTime(Date.now() + 60_000)
    service.markNeedsSignIn('c1')
    expect(publishedHealth('c1')?.signedOutSince).toBe(marked?.signedOutSince)
    expect(signedInAgain).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('marks nothing for a GitHub account or an unknown id, and keeps a missing folder', async () => {
    await seedGithub('g1', 'octo')
    const dir = await seedClaude('c1', null)
    await rm(dir, { recursive: true })
    const service = newService()
    await service.checkHealth()
    const before = events.length

    service.markNeedsSignIn('g1')
    service.markNeedsSignIn('gone')
    expect(events.length).toBe(before)

    service.markNeedsSignIn('c1')
    expect(publishedHealth('c1')).toMatchObject({ state: 'folder-missing', detail: dir })
  })

  it('keeps a mark through a check already running; the next check replaces it with what it reads', async () => {
    const dir = await seedClaude('c1', null)
    await writeFile(join(dir, '.stub-status.json'), '{"loggedIn":true,"email":null}')
    const signedInAgain = vi.fn()
    const path = Promise.withResolvers<string>()
    const pathValue = vi.fn(() => path.promise)
    const service = newService({ signedInAgain, pathValue })
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    const checking = service.checkHealth()

    // Same millisecond, before the check has probed anything.
    service.markNeedsSignIn('c1')
    path.resolve(pathOf(FIXTURE_BIN, process.env['PATH'] ?? ''))
    await checking
    expect(publishedHealth('c1')).toMatchObject({ state: 'signed-out' })

    pathValue.mockResolvedValue(pathOf(FIXTURE_BIN, process.env['PATH'] ?? ''))
    await service.checkHealth()
    expect(publishedHealth('c1')).toMatchObject({ state: 'ok', signedOutSince: undefined })
    expect(signedInAgain).toHaveBeenCalledExactlyOnceWith('c1', 'check')
    vi.useRealTimers()
  })

  it('keeps a refused account marked through a check that reads it as signed in', async () => {
    const dir = await seedClaude('c1', null)
    await writeFile(join(dir, '.stub-status.json'), '{"loggedIn":true,"email":null}')
    const signedInAgain = vi.fn()
    const service = newService({ signedInAgain, refusesSignIn: (id) => id === 'c1' })
    service.markNeedsSignIn('c1')
    const marked = publishedHealth('c1')
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 })

    await service.checkHealth()
    expect(service.needsSignIn('c1')).toBe(true)
    expect(publishedHealth('c1')?.signedOutSince).toBe(marked?.signedOutSince)
    expect(signedInAgain).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it("reports this computer's own Claude and Codex sign-ins, which have no folder of Moly's", async () => {
    cli.claudeStatus.mockImplementation(async (_bin, dir) => ({
      loggedIn: dir === null,
      email: dir === null ? 'me@x.test' : null
    }))
    cli.codexStatus.mockResolvedValue({ loggedIn: false })

    const health = await newService().checkHealth()

    expect(health.map(({ kind, id, state, email }) => ({ kind, id, state, email }))).toEqual([
      { kind: 'claude', id: 'default:claude', state: 'ok', email: 'me@x.test' },
      { kind: 'codex', id: 'default:codex', state: 'signed-out', email: undefined }
    ])
    expect(publishedHealth('default:claude')).toEqual(health[0])
  })

  it('reports unknown with the reason when a CLI is not installed', async () => {
    await seedClaude('c1', null)
    const service = newService({ pathValue: async () => sandbox })

    const [health] = await service.checkHealth()

    expect(health).toMatchObject({
      id: 'c1',
      state: 'unknown',
      detail: t('errors.notFoundInFolders', { bin: 'claude', folders: sandbox })
    })
  })
})

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
}
async function complete(): Promise<LoginEvent> {
  page.resolve(null)
  exit.resolve(success)
  await vi.advanceTimersByTimeAsync(2 * PROBE_RETRY_MS)
  return finished.promise
}
describe('hidden sign-in', () => {
  beforeEach(() => {
    vi.useFakeTimers({ fakeNodeBuiltins: true })
    cli.claudeStatus.mockResolvedValue({ loggedIn: true, email: 'a@x.test' })
    cli.codexStatus.mockResolvedValue({ loggedIn: true })
    cli.ghStatus.mockResolvedValue({ login: 'octo', ok: true, error: null })
  })
  it.each([false, true])(
    'applies the new-account default to Claude only at registration (%s)',
    async (enabled) => {
      const vendor = 'claude'
      expect(store.get().settings.startWindowForNewAccounts).toBe(true)
      store.update((draft) => {
        draft.settings.startWindowForNewAccounts = enabled
      })
      const service = newService()
      await service.startLogin(vendor, {})
      expect(await complete()).toMatchObject({ status: 'done' })
      const account = store.get().aiAccounts[0]
      expect(account.startWindow).toBe(enabled)
      service.setWindowStart(account.id, !enabled)
      store.update((draft) => {
        draft.settings.startWindowForNewAccounts = !enabled
      })
      expect(store.get().aiAccounts[0].startWindow).toBe(!enabled)
      expect(() => service.setWindowStart('missing', true)).toThrow('Unknown account')
    }
  )

  it('never turns the 5-hour switch on for a Codex account, which has a weekly limit only', async () => {
    const service = newService()
    await service.startLogin('codex', {})
    expect(await complete()).toMatchObject({ status: 'done' })
    const account = store.get().aiAccounts[0]
    expect(account.startWindow).toBe(false)
    expect(() => service.setWindowStart(account.id, true)).toThrow('Unknown account')
  })

  it('freezes and unfreezes an account, refusing an unknown space or a passed reset', () => {
    const service = newService()
    store.update((draft) => {
      draft.aiAccounts.push({
        id: 'a',
        vendor: 'claude',
        label: 'A',
        email: null,
        configDir: '/a',
        createdAt: AT
      })
    })
    const spaceId = store.get().spaces[0].id
    const until = new Date(Date.now() + 3_600_000).toISOString()
    service.freeze('a', { spaceId, until })
    expect(store.get().aiAccounts[0].freeze).toEqual({ spaceId, until })
    service.unfreeze('a')
    expect(store.get().aiAccounts[0].freeze).toBeUndefined()
    const invalid = t('errors.freezeInvalid')
    expect(() => service.freeze('a', { spaceId: 'gone', until: null })).toThrow(invalid)
    expect(() => service.freeze('a', { spaceId: null, until: AT })).toThrow(invalid)
    expect(() => service.freeze('missing', { spaceId: null, until: null })).toThrow(
      'Unknown account'
    )
    expect(() => service.unfreeze('missing')).toThrow('Unknown account')
  })

  it.each(['codex', 'claude', 'codex-claim'] as const)(
    'refuses a duplicate %s identity and removes its new folder',
    async (format) => {
      const kind = format === 'codex-claim' ? 'codex' : format
      const dir = accountDir(kind, 'existing')
      await mkdir(dir, { recursive: true })
      store.update((draft) => {
        draft.aiAccounts.push({
          id: 'existing',
          vendor: kind,
          label: 'Work',
          email: 'a@x.test',
          configDir: dir,
          createdAt: AT
        })
      })
      const identityFile = kind === 'codex' ? 'auth.json' : '.claude.json'
      const identity =
        kind === 'codex'
          ? format === 'codex-claim'
            ? {
                tokens: {
                  id_token: [
                    'fake',
                    Buffer.from(
                      JSON.stringify({
                        'https://api.openai.com/auth': { chatgpt_account_id: 'chatgpt-1' }
                      })
                    ).toString('base64url'),
                    'fake'
                  ].join('.')
                }
              }
            : { tokens: { account_id: 'chatgpt-1' } }
          : { oauthAccount: { emailAddress: 'A@x.test', organizationUuid: 'org-1' } }
      await writeFile(join(dir, identityFile), JSON.stringify(identity))
      const service = newService()
      await service.startLogin(kind, {})
      const newDir = launch.mock.calls[0][2] as string
      await writeFile(join(newDir, identityFile), JSON.stringify(identity))
      expect(await complete()).toMatchObject({
        status: 'failed',
        message: 'Already added as Work',
        existingAccountId: 'existing'
      })
      expect(store.get().aiAccounts).toHaveLength(1)
      expect(await exists(newDir)).toBe(false)
      expect(await exists(dir)).toBe(true)
      expect(JSON.stringify(events)).not.toContain('chatgpt-1')
      expect(JSON.stringify(events)).not.toContain('org-1')
    }
  )

  it('allows a different Codex identity and reuses its folder when signing in again', async () => {
    const dir = accountDir('codex', 'existing')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'auth.json'), JSON.stringify({ tokens: { account_id: 'chatgpt-1' } }))
    store.update((draft) => {
      draft.aiAccounts.push({
        id: 'existing',
        vendor: 'codex',
        label: 'Work',
        email: null,
        configDir: dir,
        createdAt: AT
      })
    })
    const service = newService()
    await service.startLogin('codex', {})
    const newDir = launch.mock.calls[0][2] as string
    await writeFile(
      join(newDir, 'auth.json'),
      JSON.stringify({ tokens: { account_id: 'chatgpt-2' } })
    )
    expect(await complete()).toMatchObject({ status: 'done' })
    expect(store.get().aiAccounts).toHaveLength(2)
    const account = store.get().aiAccounts.find((entry) => entry.configDir === newDir)
    if (!account) throw new Error('Account missing')
    finished = Promise.withResolvers<LoginEvent>()
    await service.startLogin('codex', { accountId: account.id })
    expect(await complete()).toMatchObject({ status: 'done' })
    expect(store.get().aiAccounts).toHaveLength(2)
    expect(await exists(newDir)).toBe(true)
  })

  it('signs in again to one of several existing duplicates without refusing it', async () => {
    const dirs: string[] = []
    for (const id of ['d1', 'd2']) {
      const dir = accountDir('codex', id)
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'auth.json'), JSON.stringify({ tokens: { account_id: 'same' } }))
      store.update((draft) => {
        draft.aiAccounts.push({
          id,
          vendor: 'codex',
          label: id,
          email: null,
          configDir: dir,
          createdAt: AT
        })
      })
      dirs.push(dir)
    }
    await newService().startLogin('codex', { accountId: 'd1' })
    expect(await complete()).toMatchObject({ status: 'done' })
    expect(store.get().aiAccounts).toHaveLength(2)
    expect(await exists(dirs[0])).toBe(true)
  })

  it('ignores an existing account whose identity file is unreadable', async () => {
    const dir = accountDir('codex', 'broken')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'auth.json'), 'not json')
    store.update((draft) => {
      draft.aiAccounts.push({
        id: 'broken',
        vendor: 'codex',
        label: 'Broken',
        email: null,
        configDir: dir,
        createdAt: AT
      })
    })
    await newService().startLogin('codex', {})
    const newDir = launch.mock.calls[0][2] as string
    await writeFile(join(newDir, 'auth.json'), JSON.stringify({ tokens: { account_id: 'x' } }))
    expect(await complete()).toMatchObject({ status: 'done' })
    expect(store.get().aiAccounts).toHaveLength(2)
  })

  it('keeps the folder of a refused Claude sign-in when its credentials cannot be deleted', async () => {
    const dir = await seedClaude('c1', 'a@x.test')
    await writeFile(
      join(dir, '.claude.json'),
      JSON.stringify({ oauthAccount: { emailAddress: 'a@x.test' } })
    )
    security.mockResolvedValue({ code: 1, stdout: '', stderr: '' })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await newService().startLogin('claude', {})
    const newDir = launch.mock.calls[0][2] as string
    await writeFile(
      join(newDir, '.claude.json'),
      JSON.stringify({ oauthAccount: { emailAddress: 'a@x.test' } })
    )
    expect(await complete()).toMatchObject({ status: 'failed', existingAccountId: 'c1' })
    expect(await exists(newDir)).toBe(true)
    expect(store.get().aiAccounts).toHaveLength(1)
  })

  it('reports unreadable identity files without exposing their contents', async () => {
    await newService().startLogin('codex', {})
    const dir = launch.mock.calls[0][2] as string
    await writeFile(join(dir, 'auth.json'), '{"private-identity": tok-1')
    expect(await complete()).toMatchObject({
      status: 'failed',
      message: 'Could not read this account’s identity. Sign in again from Accounts.'
    })
    expect(store.get().aiAccounts).toEqual([])
    expect(await exists(dir)).toBe(false)
    expect(JSON.stringify(events)).not.toContain('private-identity')
    expect(JSON.stringify(events)).not.toContain('tok-1')
  })

  it('allows the same Claude email only in a different organisation', async () => {
    const dir = await seedClaude('c1', 'a@x.test')
    await writeFile(
      join(dir, '.claude.json'),
      JSON.stringify({ oauthAccount: { emailAddress: 'a@x.test', organizationUuid: 'org-1' } })
    )
    await newService().startLogin('claude', {})
    const newDir = launch.mock.calls[0][2] as string
    await writeFile(
      join(newDir, '.claude.json'),
      JSON.stringify({ oauthAccount: { emailAddress: 'a@x.test', organizationUuid: 'org-2' } })
    )
    expect(await complete()).toMatchObject({ status: 'done' })
    expect(store.get().aiAccounts).toHaveLength(2)
  })

  it.each(['setup', 'running', 'stopping'] as const)(
    'refuses removal during sign-in %s and allows it after cancellation',
    async (stage) => {
      const dir = await seedClaude('c1', null)
      await seedClaude('c2', null)
      const path = Promise.withResolvers<string>()
      const stopped = Promise.withResolvers<void>()
      const service = newService(stage === 'setup' ? { pathValue: () => path.promise } : {})
      const starting = service.startLogin('claude', { accountId: 'c1' })
      let cancelling: Promise<void> | undefined
      if (stage !== 'setup') await starting
      if (stage === 'stopping') {
        hidden.stop = vi.fn(() => stopped.promise)
        cancelling = service.cancelActiveLogin()
      }
      try {
        await expect(service.remove('claude', 'c1')).rejects.toThrow(
          'Finish signing in to this account before removing it'
        )
        expect(await exists(dir)).toBe(true)
        expect(store.get().aiAccounts.map(({ id }) => id)).toContain('c1')
        await service.remove('claude', 'c2')
      } finally {
        cancelling ??= service.cancelActiveLogin()
        path.resolve(FIXTURE_BIN)
        stopped.resolve()
        exit.resolve(success)
        await starting
        await cancelling
      }
      await service.remove('claude', 'c1')
      expect(await exists(dir)).toBe(false)
    }
  )

  it('keeps a newly signed-in account healthy when an older health check finishes', async () => {
    await seedClaude('c-old', null)
    const { started, release } = holdNextClaudeStatus()
    const service = newService()
    const checking = service.checkHealth()
    await started
    await vi.advanceTimersByTimeAsync(1)

    cli.claudeStatus.mockResolvedValue({ loggedIn: true, email: 'new@x.test' })
    await service.startLogin('claude', {})
    await complete()
    expect(await finished.promise).toMatchObject({ status: 'done' })
    const account = store.get().aiAccounts.find(({ id }) => id !== 'c-old')
    if (!account) throw new Error('Sign-in did not register an account')
    const signedInHealth = publishedHealth(account.id)
    expect(signedInHealth).toMatchObject({ id: account.id, state: 'ok' })

    release({ loggedIn: false, email: null })
    await checking

    expect(publishedHealth(account.id)).toEqual(signedInHealth)
    expect(publishedHealth('c-old')).toMatchObject({ state: 'signed-out' })
    expect(events.at(-1)).toEqual({
      type: 'accounts-health',
      health: expect.arrayContaining([signedInHealth, publishedHealth('c-old')])
    })
  })

  it('keeps an account signing in again healthy when an older health check finishes', async () => {
    await seedClaude('c1', null)
    const { started, release } = holdNextClaudeStatus()
    const service = newService()
    const checking = service.checkHealth()
    await started
    await vi.advanceTimersByTimeAsync(1)

    await service.startLogin('claude', { accountId: 'c1' })
    cli.claudeStatus.mockResolvedValue({ loggedIn: true, email: 'new@x.test' })
    await complete()
    expect(await finished.promise).toMatchObject({ status: 'done' })

    release({ loggedIn: false, email: null })
    await checking

    expect(publishedHealth('c1')).toMatchObject({ state: 'ok' })
  })

  it.each([
    ['signed in', true],
    ['signed out', false]
  ])('tells once when an existing account that was %s signs in again', async (_state, loggedIn) => {
    await seedClaude('c1', null)
    const signedInAgain = vi.fn()
    const service = newService({ signedInAgain })
    cli.claudeStatus.mockResolvedValueOnce({ loggedIn, email: null })
    await service.checkHealth()

    await service.startLogin('claude', { accountId: 'c1' })
    expect(await complete()).toMatchObject({ status: 'done' })

    expect(signedInAgain).toHaveBeenCalledExactlyOnceWith('c1', 'signIn')
  })

  it.each([
    ['a new account', async () => ({ kind: 'claude' as const, opts: {} })],
    [
      'a GitHub account',
      async () => {
        await seedGithub('g1', 'octo')
        return { kind: 'github' as const, opts: { accountId: 'g1' } }
      }
    ]
  ])('does not tell %s signed in again', async (_name, seed) => {
    const { kind, opts } = await seed()
    const signedInAgain = vi.fn()
    const service = newService({ signedInAgain })
    await service.checkHealth()

    await service.startLogin(kind, opts)
    expect(await complete()).toMatchObject({ status: 'done' })

    expect(signedInAgain).not.toHaveBeenCalled()
  })

  it('copies GitHub code before opening once and publishes the prompt', async () => {
    const actions: string[] = []
    const service = newService({
      copyText: (code) => {
        actions.push(code)
      },
      openUrl: async (url) => {
        actions.push(url)
      }
    })
    const { loginId } = await service.startLogin('github', {})
    page.resolve(prompt)
    await settle()
    expect(actions).toEqual([prompt.code, prompt.url])
    expect(events).toContainEqual({
      type: 'login-status',
      loginId,
      status: 'waiting',
      prompt: { code: prompt.code, pasteCode: false }
    })
    expect(await complete()).toMatchObject({ status: 'done' })
    expect(store.get().githubAccounts).toMatchObject([{ login: 'octo' }])
    expect(actions).toHaveLength(2)
  })
  it('keeps waiting and opens the page if copying the GitHub code fails', async () => {
    const openUrl = vi.fn(async () => {})
    const service = newService({
      openUrl,
      copyText: () => {
        throw new Error('private clipboard detail')
      }
    })
    const { loginId } = await service.startLogin('github', {})
    page.resolve(prompt)
    await settle()
    expect(events).toContainEqual({
      type: 'login-status',
      loginId,
      status: 'waiting',
      message: 'Could not copy the sign-in code',
      prompt: { code: prompt.code, pasteCode: false }
    })
    expect(openUrl).toHaveBeenCalledExactlyOnceWith(prompt.url)
    expect(events.some((event) => event.type === 'login-status' && event.status === 'failed')).toBe(
      false
    )
    expect(JSON.stringify(events)).not.toContain('private clipboard detail')
    await service.cancelActiveLogin()
  })
  it('preserves the unknown-account failure message including its UUID', async () => {
    const id = randomUUID()
    await seedClaude(id, 'old@x.test')
    const service = newService()
    await service.startLogin('claude', { accountId: id })
    page.resolve(claudePage)
    await settle()
    store.update((draft) => {
      draft.aiAccounts = draft.aiAccounts.filter((account) => account.id !== id)
    })
    expect(await complete()).toMatchObject({ status: 'failed', message: `Unknown account ${id}` })
  })
  it('a cancelled sign in again keeps its existing folder', async () => {
    const dir = await seedClaude('c1', 'old@x.test')
    const service = newService()
    await service.startLogin('claude', { accountId: 'c1' })
    await service.cancelActiveLogin()
    expect(await exists(dir)).toBe(true)
    expect(store.get().aiAccounts).toMatchObject([{ id: 'c1', email: 'old@x.test' }])
  })
  it('a cancel while stopping after a successful probe prevents registration', async () => {
    const stopping = Promise.withResolvers<void>()
    const reached = Promise.withResolvers<void>()
    hidden.stop = vi.fn(() => {
      reached.resolve()
      return stopping.promise
    })
    const service = newService()
    await service.startLogin('claude', {})
    page.resolve(null)
    exit.resolve(success)
    await reached.promise
    const cancelling = service.cancelActiveLogin()
    stopping.resolve()
    await cancelling
    expect(store.get().aiAccounts).toEqual([])
    expect(await finished.promise).toMatchObject({ status: 'cancelled' })
  })
  it('keeps waiting after browser failure and lets openPage retry', async () => {
    const openUrl = vi
      .fn()
      .mockRejectedValueOnce(new Error('unsafe external error'))
      .mockResolvedValue(undefined)
    const service = newService({ openUrl })
    const { loginId } = await service.startLogin('github', {})
    page.resolve(prompt)
    await settle()
    expect(events.at(-1)).toMatchObject({
      status: 'waiting',
      message: 'Could not open the browser',
      prompt: { code: prompt.code }
    })
    await service.openPage(loginId)
    expect(openUrl).toHaveBeenCalledTimes(2)
    await service.cancelActiveLogin()
  })
  it.each(['claude', 'codex'] as const)(
    '%s publishes a browser fallback without opening it',
    async (kind) => {
      const openUrl = vi.fn(async () => {})
      const service = newService({ openUrl })
      const { loginId } = await service.startLogin(kind, {})
      page.resolve(claudePage)
      await settle()
      expect(events.at(-1)).toMatchObject({ prompt: { code: null, pasteCode: kind === 'claude' } })
      expect(openUrl).not.toHaveBeenCalled()
      if (kind === 'claude') {
        await service.submitCode(loginId, ' ok#state ')
        expect(hidden.writeLine).toHaveBeenCalledWith('ok#state\n')
      }
      await service.cancelActiveLogin()
    }
  )
  it('never emits, persists or logs submitted codes or their halves, even on an echo', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const service = newService()
    const { loginId } = await service.startLogin('claude', {})
    page.resolve(claudePage)
    await settle()
    await service.submitCode(loginId, 'secretcode#secretstate')
    exit.resolve({
      ...success,
      code: 1,
      tails: {
        stdout: '',
        stderr:
          'Failed secretcode#secretstate secretcode secretstate https://claude.com/a?token=fake'
      }
    })
    const result = await finished.promise
    expect(result).toMatchObject({ status: 'failed', detail: 'Failed … … … https://claude.com/a' })
    const exposed = JSON.stringify([events, store.get(), log.mock.calls, warn.mock.calls])
    expect(exposed).not.toContain('secretcode')
    expect(exposed).not.toContain('secretstate')
  })
  it('requires a signed-in probe after exit zero, retrying signed-out status three times', async () => {
    cli.claudeStatus.mockResolvedValue({ loggedIn: false, email: null })
    const service = newService()
    await service.startLogin('claude', {})
    page.resolve(null)
    exit.resolve({ ...success, tails: { stdout: '', stderr: 'Last error line' } })
    await vi.advanceTimersByTimeAsync(2 * PROBE_RETRY_MS)
    expect(await finished.promise).toMatchObject({
      status: 'failed',
      message: 'Sign-in ended before the account was signed in.',
      detail: 'Last error line'
    })
    expect(cli.claudeStatus).toHaveBeenCalledTimes(3)
  })
  it('does not probe or report success after nonzero exit on sign in again', async () => {
    const dir = await seedClaude('c1', 'old@x.test')
    const service = newService()
    await service.startLogin('claude', { accountId: 'c1' })
    page.resolve(null)
    exit.resolve({ ...success, code: 1 })
    expect(await finished.promise).toMatchObject({ status: 'failed' })
    expect(cli.claudeStatus).not.toHaveBeenCalled()
    expect(await exists(dir)).toBe(true)
  })
  it.each([true, false])('retries probe errors with final success=%s', async (succeeds) => {
    cli.claudeStatus.mockRejectedValue(new Error('claude printed a status that could not be read'))
    if (succeeds)
      cli.claudeStatus
        .mockRejectedValueOnce(new Error('first'))
        .mockRejectedValueOnce(new Error('second'))
        .mockResolvedValueOnce({ loggedIn: true, email: 'a@x.test' })
    const service = newService()
    await service.startLogin('claude', {})
    expect(await complete()).toMatchObject(
      succeeds
        ? { status: 'done' }
        : { status: 'failed', message: 'claude printed a status that could not be read' }
    )
    expect(cli.claudeStatus).toHaveBeenCalledTimes(3)
  })
  it.each(['before-page', 'browser', 'probe'] as const)(
    'cancel during %s wins and registers nothing',
    async (stage) => {
      const browser = Promise.withResolvers<void>()
      const openUrl = vi.fn(() => browser.promise)
      const copyText = vi.fn()
      const service = newService({ openUrl, copyText })
      const { loginId } = await service.startLogin('github', {})
      if (stage !== 'before-page') {
        page.resolve(prompt)
        await settle()
      }
      if (stage === 'probe') {
        browser.resolve()
        exit.resolve(success)
        cli.ghStatus.mockImplementation(() => new Promise(() => {}))
        await settle()
      }
      await service.cancelLogin(loginId)
      page.resolve(prompt)
      browser.resolve()
      await settle()
      expect(await finished.promise).toMatchObject({ status: 'cancelled' })
      expect(hidden.stop).toHaveBeenCalled()
      expect(copyText).toHaveBeenCalledTimes(stage === 'before-page' ? 0 : 1)
      expect(openUrl).toHaveBeenCalledTimes(stage === 'before-page' ? 0 : 1)
      expect(store.get().githubAccounts).toEqual([])
    }
  )
  it('times out a running CLI and clears every timer', async () => {
    const service = newService()
    await service.startLogin('claude', {})
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS)
    expect(await finished.promise).toMatchObject({
      status: 'failed',
      message: 'Sign-in did not finish in time. Try again.'
    })
    expect(hidden.stop).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('quit waits for stop and exit before removing the new folder', async () => {
    const stopped = Promise.withResolvers<void>()
    hidden.stop = vi.fn(() => stopped.promise)
    const service = newService()
    await service.startLogin('claude', {})
    const dir = await onlyFolder('claude')
    const cancelling = service.cancelActiveLogin()
    await settle()
    expect(hidden.stop).toHaveBeenCalled()
    expect(await exists(dir)).toBe(true)
    stopped.resolve()
    await settle()
    expect(await exists(dir)).toBe(true)
    exit.resolve(success)
    await cancelling
    expect(await exists(dir)).toBe(false)
    expect(await readFile(join(claudeBase, 'skills/s/SKILL.md'), 'utf8')).toBe('skill')
  })
  it('keeps the folder and reports it when stop rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    hidden.stop = vi.fn(async () => {
      throw new Error('stop failed')
    })
    const service = newService()
    await service.startLogin('claude', {})
    const dir = await onlyFolder('claude')
    await service.cancelActiveLogin()
    expect(await exists(dir)).toBe(true)
    expect(await finished.promise).toMatchObject({ status: 'cancelled', detail: dir })
  })
  it('refuses removal of an existing account when stop rejects', async () => {
    const dir = await seedClaude('c1', null)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    hidden.stop = vi.fn(async () => {
      throw new Error('stop failed')
    })
    const service = newService()
    await service.startLogin('claude', { accountId: 'c1' })
    await service.cancelActiveLogin()
    await expect(service.remove('claude', 'c1')).rejects.toThrow(
      "This account's sign-in could not be stopped, so its folder is still in use"
    )
    expect(await exists(dir)).toBe(true)
    expect(store.get().aiAccounts.map(({ id }) => id)).toContain('c1')
  })
  it('fails unreadable or unexpected pages and stops the run', async () => {
    const service = newService()
    await service.startLogin('claude', {})
    page.reject(new Error('Unexpected sign-in address from claude: example.com'))
    expect(await finished.promise).toMatchObject({
      status: 'failed',
      message: 'Unexpected sign-in address from claude: example.com'
    })
    expect(hidden.stop).toHaveBeenCalled()
  })
  it('reports the retained folder when shutdown fails after a failed sign-in', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    hidden.stop = vi.fn(async () => {
      throw new Error('stop failed')
    })
    const service = newService()
    await service.startLogin('claude', {})
    const dir = await onlyFolder('claude')
    page.resolve(null)
    exit.resolve({ ...success, code: 1 })
    const result = await finished.promise
    expect(result).toMatchObject({
      status: 'failed',
      message: t('errors.accountLoginEnded')
    })
    expect(result.detail).toContain(t('accounts.folderLeftBehind'))
    expect(result.detail).toContain(dir)
    expect(await exists(dir)).toBe(true)
  })
  it.each(['github', 'claude', 'codex'] as const)(
    'validates active id, ready page and code support for %s',
    async (kind) => {
      const service = newService()
      const { loginId } = await service.startLogin(kind, {})
      await expect(service.openPage('other')).rejects.toThrow('Unknown sign-in other')
      await expect(service.submitCode('other', 'ok#state')).rejects.toThrow('Unknown sign-in other')
      await expect(service.openPage(loginId)).rejects.toThrow('The sign-in page is not ready yet')
      await expect(service.submitCode(loginId, 'ok#state')).rejects.toThrow(
        'The sign-in page is not ready yet'
      )
      page.resolve(kind === 'github' ? prompt : claudePage)
      await settle()
      if (kind !== 'claude')
        await expect(service.submitCode(loginId, 'ok#state')).rejects.toThrow(
          'This sign-in takes no code'
        )
      else
        await expect(service.submitCode(loginId, 'partial')).rejects.toThrow('Paste the whole code')
      await service.cancelActiveLogin()
    }
  )
  it('passes the clean shell environment to the run and its status probe', async () => {
    const service = newService()
    await service.startLogin('claude', {})
    await complete()
    const env = launch.mock.calls[0][3]
    expect(env).toMatchObject({ HTTPS_PROXY: 'https://proxy.test' })
    expect(env).not.toHaveProperty('GH_TOKEN')
    expect(env).not.toHaveProperty('CLAUDE_CODE_OAUTH_REFRESH_TOKEN')
    expect(env).not.toHaveProperty('CODEX_ACCESS_TOKEN')
    expect(cli.claudeStatus.mock.calls[0][2]).toEqual(env)
  })
  it('refuses same-email Claude profiles when their organisations cannot be distinguished', async () => {
    await seedClaude('c0', 'a@x.test')
    const service = newService()
    await service.startLogin('claude', {})
    expect(await complete()).toMatchObject({
      status: 'failed',
      message: 'Already added as Work',
      existingAccountId: 'c0'
    })
    expect(store.get().aiAccounts).toHaveLength(1)
  })
  describe('with a login the gh on this computer already has', () => {
    let ghFolder: string
    let service: AccountService
    beforeEach(async () => {
      ghFolder = join(sandbox, 'gh')
      await mkdir(ghFolder)
      const entry = (login: string, extra: object = {}): object => ({
        login,
        state: 'success',
        scopes: 'gist, repo, workflow',
        ...extra
      })
      await writeFile(
        join(ghFolder, '.stub-hosts.json'),
        JSON.stringify({
          hosts: {
            'github.com': [
              entry('Octo'),
              entry('cat'),
              entry('old', { state: 'error' }),
              entry('expiring', { refreshable: true }),
              entry('narrow', { scopes: 'gist, repo' })
            ]
          }
        })
      )
      service = newService({ shellEnv: async () => ({ GH_CONFIG_DIR: ghFolder }) })
    })
    it('offers the working logins Moly does not have', async () => {
      await seedGithub('g0', 'octo')
      expect(await service.availableGhLogins()).toEqual(['cat'])
    })
    it('hands its token to the sign-in and keeps it out of a failure', async () => {
      await writeFile(join(ghFolder, '.stub-token'), 'gh-secret')
      await service.startLogin('github', { ghLogin: 'cat' })
      expect(launch.mock.calls[0][4]).toBe('gh-secret')
      page.resolve(null)
      const tails = { stdout: '', stderr: 'bad token gh-secret\n' }
      exit.resolve({ code: 1, signal: null, tails })
      expect(await finished.promise).toMatchObject({ status: 'failed', detail: 'bad token …' })
    })
    it.each(['expiring', 'narrow'])('starts nothing for the %s login', async (ghLogin) => {
      await writeFile(join(ghFolder, '.stub-token'), 'gh-secret')
      await expect(service.startLogin('github', { ghLogin })).rejects.toThrow(
        t('errors.ghLoginUnusable', { login: ghLogin })
      )
      expect(launch).not.toHaveBeenCalled()
    })
    it('starts nothing when gh has lost the token', async () => {
      await expect(service.startLogin('github', { ghLogin: 'cat' })).rejects.toThrow(
        t('errors.ghLoginUnusable', { login: 'cat' })
      )
      expect(launch).not.toHaveBeenCalled()
      expect(await exists(join(accountsRoot, 'github'))).toBe(false)
    })
  })
  it('refuses a duplicate GitHub login and removes its new folder', async () => {
    await seedGithub('g0', 'octo')
    const service = newService()
    await service.startLogin('github', {})
    expect(await complete()).toMatchObject({ status: 'failed', message: 'Already added as octo' })
    expect(await readdir(join(accountsRoot, 'github'))).toEqual(['g0'])
  })
  it('reuses a missing account folder and updates its email', async () => {
    const dir = await seedClaude('c1', 'old@x.test')
    await rm(dir, { recursive: true })
    const service = newService()
    await service.startLogin('claude', { accountId: 'c1' })
    expect(await readlink(join(dir, 'skills'))).toBe(join(claudeBase, 'skills'))
    expect(await complete()).toMatchObject({ status: 'done' })
    expect(store.get().aiAccounts).toMatchObject([
      { id: 'c1', configDir: dir, email: 'a@x.test', label: 'Work' }
    ])
  })
  it('forgets a finished sign-in only once the state naming its account is saved', async () => {
    await store.flush()
    await mkdir(join(sandbox, 'state.json.tmp'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const service = newService()
    await service.startLogin('codex', {})
    const dir = launch.mock.calls[0][2] as string
    expect(await complete()).toMatchObject({ status: 'done' })
    expect(await readPendingSignIn()).toMatchObject({ kind: 'codex', dir, isNew: true })
    await rm(join(sandbox, 'state.json.tmp'), { recursive: true })
  })
  it('uses a short Claude default even when sign-in reports an email', async () => {
    await newService().startLogin('claude', {})
    await complete()
    expect(store.get().aiAccounts).toMatchObject([{ label: 'Claude 1', email: 'a@x.test' }])
  })
  it('provisions Codex config and chooses its default label', async () => {
    const service = newService()
    await service.startLogin('codex', {})
    const dir = await onlyFolder('codex')
    expect(await readFile(join(dir, 'config.toml'), 'utf8')).toContain('gpt-test')
    await complete()
    expect(store.get().aiAccounts).toMatchObject([{ label: 'Codex 1' }])
  })
  it('permits only one sign-in and starts no CLI after cancellation during provisioning', async () => {
    const service = newService()
    provisioning.onProvisioned = () => {
      void service.cancelActiveLogin()
    }
    await service.startLogin('claude', {})
    expect(await finished.promise).toMatchObject({ status: 'cancelled' })
    expect(launch).not.toHaveBeenCalled()
    expect(await readdir(join(accountsRoot, 'claude'))).toEqual([])
    await service.startLogin('codex', {})
    await expect(service.startLogin('github', {})).rejects.toThrow(
      'Finish the current sign-in first'
    )
    await service.cancelActiveLogin()
  })
  it('cancel during setup starts no CLI', async () => {
    const shell = Promise.withResolvers<NodeJS.ProcessEnv>()
    const service = newService({ shellEnv: () => shell.promise })
    const starting = service.startLogin('claude', {})
    const cancelling = service.cancelActiveLogin()
    shell.resolve({})
    await starting
    await cancelling
    expect(launch).not.toHaveBeenCalled()
  })
  it('reports cleanup failures without changing the outcome', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    folderRemoval.failure = new Error('disk busy')
    const service = newService()
    await service.startLogin('claude', {})
    const dir = await onlyFolder('claude')
    await service.cancelActiveLogin()
    expect(await finished.promise).toMatchObject({ status: 'cancelled', detail: dir })
    expect(await exists(dir)).toBe(true)
  })
})

describe('grok accounts', () => {
  const grokEmail = 'grok-user@example.com'
  const signedIn = (email: string | null = grokEmail): SignInExit => ({
    ...success,
    tails: { stdout: email ? `Signed in as ${email}\n` : '', stderr: '' }
  })
  async function seedGrok(id: string, email: string | null, withLogin = true): Promise<string> {
    const dir = accountDir('grok', id)
    await mkdir(dir, { recursive: true })
    if (withLogin) await writeFile(join(dir, 'auth.json'), '{"marker":"x"}')
    store.update((draft) => {
      draft.aiAccounts.push({
        id,
        vendor: 'grok',
        label: 'Grok account',
        configDir: dir,
        email,
        createdAt: AT
      })
    })
    return dir
  }
  async function signInHidden(dir: string, exitWith: SignInExit): Promise<LoginEvent> {
    await writeFile(join(dir, 'auth.json'), '{"marker":"x"}')
    page.resolve(null)
    exit.resolve(exitWith)
    return finished.promise
  }

  it('adding a Grok account runs login --oauth with GROK_HOME and HOME = the new folder and never reads auth.json', async () => {
    const log = join(sandbox, 'stub.log')
    const openUrl = vi.fn(async () => {})
    const service = newService({
      startSignIn,
      openUrl,
      shellEnv: async () => ({ PATH: process.env['PATH'] ?? '', STUB_LOG: log })
    })
    await service.startLogin('grok', {})
    const dir = await onlyFolder('grok')
    expect(await finished.promise).toMatchObject({ status: 'done' })
    expect(JSON.parse((await readFile(log, 'utf8')).trim())).toEqual({
      argv: ['login', '--oauth'],
      GROK_HOME: dir,
      HOME: dir
    })
    expect(openUrl).not.toHaveBeenCalled()
    expect(store.get().aiAccounts).toMatchObject([
      { vendor: 'grok', configDir: dir, email: grokEmail, label: 'Grok 1' }
    ])
    await store.flush()
    expect(JSON.stringify(events)).not.toContain('grok-secret-marker')
    expect(await readFile(join(sandbox, 'state.json'), 'utf8')).not.toContain('grok-secret-marker')
  })

  it('a Grok folder without auth.json reports signed out; removing the account clears grokAccountId in a space and in a project override', async () => {
    const signedOutDir = await seedGrok('g1', null, false)
    await seedGrok('g2', null)
    store.update((draft) => {
      const [space] = draft.spaces
      space.identity.grokAccountId = 'g2'
      draft.projects.push({
        id: 'p1',
        spaceId: space.id,
        name: 'p',
        slug: 'p',
        repoPath: '/repo',
        secrets: [],
        overrides: { grokAccountId: 'g2' }
      })
    })
    const service = newService()
    const health = accountsOnly(await service.checkHealth())
    expect(health).toMatchObject([
      { kind: 'grok', id: 'g1', state: 'signed-out' },
      { kind: 'grok', id: 'g2', state: 'ok' }
    ])
    expect(await exists(signedOutDir)).toBe(true)
    const state = await service.remove('grok', 'g2')
    expect(state.spaces[0].identity.grokAccountId).toBeNull()
    expect(state.projects[0].overrides.grokAccountId).toBeNull()
  })

  it('refuses a second Grok sign-in with the email of an existing Grok account', async () => {
    await seedGrok('g0', grokEmail)
    const service = newService()
    await service.startLogin('grok', {})
    const newDir = launch.mock.calls[0][2] as string
    expect(await signInHidden(newDir, signedIn())).toMatchObject({
      status: 'failed',
      message: 'Already added as Grok account',
      existingAccountId: 'g0'
    })
    expect(store.get().aiAccounts).toHaveLength(1)
    expect(await exists(newDir)).toBe(false)
  })

  it('"Sign in again" with another email updates the email and keeps it when none is printed', async () => {
    const dir = await seedGrok('g0', grokEmail)
    const service = newService()
    await service.startLogin('grok', { accountId: 'g0' })
    expect(await signInHidden(dir, signedIn('other@example.com'))).toMatchObject({ status: 'done' })
    expect(store.get().aiAccounts[0].email).toBe('other@example.com')
    finished = Promise.withResolvers<LoginEvent>()
    page = Promise.withResolvers()
    exit = Promise.withResolvers()
    hidden = { ...hidden, page: page.promise, exit: exit.promise }
    await service.startLogin('grok', { accountId: 'g0' })
    expect(await signInHidden(dir, signedIn(null))).toMatchObject({ status: 'done' })
    expect(store.get().aiAccounts[0].email).toBe('other@example.com')
  })
})

describe('rename', () => {
  it('publishes and persists the new label without changing identity or assignments', async () => {
    await seedClaude('c1', 'a@x.test')
    const before = store.get().aiAccounts[0]
    const changed = vi.fn()
    store.onChange(changed)
    const state = newService().rename('claude', 'c1', '  Personal  ')
    expect(state.aiAccounts[0]).toEqual({ ...before, label: 'Personal' })
    expect(changed).toHaveBeenCalledWith(state)
    await store.flush()
    const reloaded = new StateStore(join(sandbox, 'state.json'))
    // A store that normalises the file on load writes it back; that write must land before cleanup.
    await reloaded.flush()
    expect(reloaded.get().aiAccounts[0].label).toBe('Personal')
  })

  it('refuses empty, duplicate and unknown names without publishing a change', async () => {
    await seedClaude('c1', null, 'Work')
    await seedClaude('c2', null, 'Personal')
    const changed = vi.fn()
    store.onChange(changed)
    const service = newService()
    expect(() => service.rename('claude', 'c1', '  ')).toThrow(t('errors.accountNameEmpty'))
    expect(() => service.rename('claude', 'c1', ' Personal ')).toThrow(t('errors.accountNameTaken'))
    expect(() => service.rename('codex', 'c1', 'Work')).toThrow(
      t('errors.unknown.account', { id: 'c1' })
    )
    expect(changed).not.toHaveBeenCalled()
    expect(service.rename('claude', 'c1', 'Work').aiAccounts[0].label).toBe('Work')
  })
})

it('rejects a taken name before starting sign-in or creating a folder and stays available', async () => {
  await seedClaude('c1', null, 'Work')
  const service = newService()
  try {
    await expect(service.startLogin('claude', { label: 'Work' })).rejects.toThrow(
      t('errors.accountNameTaken')
    )
    expect(launch).not.toHaveBeenCalled()
    expect(await readdir(join(accountsRoot, 'claude'))).toEqual(['c1'])
    await expect(service.startLogin('claude', { label: 'Personal' })).resolves.toEqual({
      loginId: expect.any(String)
    })
    expect(launch).toHaveBeenCalledTimes(1)
  } finally {
    await service.cancelActiveLogin()
  }
})

it.each([
  { from: 'other', to: 'current', expired: false, allowed: false },
  { from: null, to: 'current', expired: false, allowed: false },
  { from: 'current', to: 'current', expired: false, allowed: true },
  { from: 'other', to: null, expired: false, allowed: true },
  { from: null, to: null, expired: false, allowed: true },
  { from: 'other', to: 'current', expired: true, allowed: true }
])('freeze scope replacement $from → $to, expired=$expired', ({ from, to, expired, allowed }) => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-16T12:00:00Z'))
  const service = newService()
  const spaceId = store.get().spaces[0].id
  const existing = {
    spaceId: from === 'current' ? spaceId : from,
    until: expired ? '2026-11-16T11:00:00Z' : null
  }
  store.update((draft) => {
    draft.spaces.push({ ...draft.spaces[0], id: 'other' })
    draft.aiAccounts.push({
      id: 'a',
      vendor: 'claude',
      label: 'A',
      email: null,
      configDir: '/a',
      createdAt: AT,
      freeze: existing
    })
  })
  const next = { spaceId: to === 'current' ? spaceId : to, until: '2026-11-16T14:00:00Z' }
  if (allowed) {
    service.freeze('a', next)
    expect(store.get().aiAccounts[0].freeze).toEqual(next)
  } else {
    expect(() => service.freeze('a', next)).toThrow(t('errors.freezeElsewhere'))
    expect(store.get().aiAccounts[0].freeze).toEqual(existing)
  }
})
