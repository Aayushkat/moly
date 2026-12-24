import { mkdir, mkdtemp, readFile, readdir, stat, symlink, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { paths } from '../../src/main/paths'
import * as adapters from '../../src/main/agents/adapters'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ControlledAgent, promptText } from '../fixtures/controlled-agent'
import { SELF_CHECKS, type SelfCheck, type SelfCheckContext } from '../../src/main/selfcheck/checks'
import { t } from '../../src/renderer/src/strings/t'
import { defaultState } from '../../src/main/store'
import { defaultLimitId, type AccountHealth } from '../../src/shared/types'
import { runSelfCheck } from '../../src/main/selfcheck/run'
import * as launch from '../../src/main/launch'
import { fakeCommand, STUB_BIN } from '../fixtures/fake-cli'
import { LOGINS_WORK, RUN_LOGINS_WORK, NO_READ_ERRORS, readable } from '../fixtures/cli-check'

const probeLaunch = vi.hoisted(() => ({ env: {} as NodeJS.ProcessEnv }))

vi.mock('../../src/main/agents/acp-session', () => ({ AcpSession: ControlledAgent }))
vi.mock('../../src/main/launch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/launch')>()),
  prepareSessionLaunch: async () => ({}),
  buildSessionLaunch: () => ({ env: probeLaunch.env, claudeOptions: {}, mcpServers: [] })
}))
vi.mock('../../src/main/git', () => ({ initRepo: async () => {}, git: async () => '' }))
vi.mock('../../src/main/agents/shell-path', () => ({ resolveShellEnv: async () => ({}) }))
vi.mock('../../src/main/agents/adapters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/agents/adapters')>()),
  findCliOnPath: vi.fn(async () => ({ command: 'fake', args: [] }))
}))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, readdir: vi.fn(actual.readdir) }
})
let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'moly-check-test-'))
  ControlledAgent.reset()
  probeLaunch.env = {}
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  await rm(root, { recursive: true, force: true })
})

const check = (id: string): SelfCheck => {
  const found = SELF_CHECKS.find((entry) => entry.id === id)
  if (!found) throw new Error(`Missing check ${id}`)
  return found
}

const answerWithAllowedLimit = (): void => {
  vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(async function (
    this: ControlledAgent
  ) {
    this.emit('update', {
      sessionId: 'fake',
      update: {
        sessionUpdate: 'session_info_update',
        _meta: { '_claude/rateLimit': { status: 'allowed' } }
      }
    })
    return { stopReason: 'end_turn' }
  })
}

it.each(['strict', 'own-config', 'strict and own-config'] as const)(
  'probes the default login in a Shared space when a later %s space has no Claude accounts',
  async (isolation) => {
    const state = defaultState()
    const shared = state.spaces[0]
    const isolated = {
      ...structuredClone(shared),
      id: 'isolated',
      strictMode: isolation !== 'own-config',
      configMode: isolation === 'strict' ? ('shared' as const) : ('own' as const)
    }
    state.spaces.push(isolated)
    const build = vi.spyOn(launch, 'buildSessionLaunch')
    answerWithAllowedLimit()

    const result = await check('limit-event').run({
      pathValue: '',
      nodeRunner: process.execPath,
      ...LOGINS_WORK,
      tmpRoot: root,
      state: () => state
    })

    expect(result).toEqual({
      state: 'passed',
      detail: t('selfcheck.limitEventPresent', { count: 1 })
    })
    expect(build).toHaveBeenCalledOnce()
    expect(build.mock.calls[0][0].projects.at(-1)?.spaceId).toBe(shared.id)
    expect(build.mock.calls[0][0].sessions.at(-1)?.accountId).toBeNull()
  }
)

it.each([false, true])(
  'reports the default login as not checked without a suitable space (named account: %s)',
  async (namedAccount) => {
    const state = defaultState()
    state.spaces[0].strictMode = true
    state.spaces[0].configMode = 'own'
    if (namedAccount) {
      const accountSpace = { ...structuredClone(state.spaces[0]), id: 'account-space' }
      accountSpace.identity.claudeAccountIds = ['account']
      state.spaces.push(accountSpace)
      state.aiAccounts.push({
        id: 'account',
        vendor: 'claude',
        label: 'Test',
        configDir: root,
        email: null,
        createdAt: ''
      })
    }
    const build = vi.spyOn(launch, 'buildSessionLaunch')
    answerWithAllowedLimit()

    const result = await check('limit-event').run({
      pathValue: '',
      nodeRunner: process.execPath,
      ...LOGINS_WORK,
      tmpRoot: root,
      state: () => state
    })

    expect(result.state).toBe(namedAccount ? 'passed' : 'skipped')
    expect(result.detail).toContain(t('selfcheck.limitEventDefaultNotChecked'))
    expect(build).toHaveBeenCalledTimes(namedAccount ? 1 : 0)
    if (namedAccount) {
      expect(build.mock.calls[0][0].sessions.at(-1)?.accountId).toBe('account')
      expect(result.detail).toContain(t('selfcheck.limitEventPresent', { count: 1 }))
    }
  }
)

const isolatesAndRemoves = async (id: string, selected: boolean): Promise<void> => {
  const home = join(root, 'account')
  const projects = join(home, 'projects')
  await mkdir(join(projects, 'unrelated'), { recursive: true })
  await writeFile(join(projects, 'unrelated', 'keep.jsonl'), 'keep')
  vi.spyOn(paths, 'claudeBase').mockReturnValue(selected ? join(root, 'default') : home)
  if (selected) probeLaunch.env = { CLAUDE_CONFIG_DIR: home }
  const state = defaultState()
  state.aiAccounts.push({
    id: 'a',
    vendor: 'claude',
    label: 'Test',
    configDir: home,
    email: null,
    createdAt: ''
  })
  state.spaces[0].identity.claudeAccountIds = ['a']
  const claude = new Set<ControlledAgent>()
  const workdirs: string[] = []
  const spawn = ControlledAgent.spawn.bind(ControlledAgent)
  vi.spyOn(ControlledAgent, 'spawn').mockImplementation(async (options) => {
    const agent = await spawn(options)
    if (options.kind === 'claude') claude.add(agent)
    workdirs.push(options.cwd)
    if (selected) expect(options.baseEnv?.CLAUDE_CONFIG_DIR).toBe(home)
    return agent
  })
  const newSession = ControlledAgent.prototype.newSession
  const sources: unknown[] = []
  vi.spyOn(ControlledAgent.prototype, 'newSession').mockImplementation(async function (
    this: ControlledAgent,
    meta,
    servers
  ) {
    const result = await newSession.call(this, meta, servers)
    if (!claude.has(this)) return result
    sources.push(
      (meta?.claudeCode?.options as { settingSources?: unknown } | undefined)?.settingSources
    )
    const folder = join(projects, result.sessionId)
    await mkdir(join(folder, 'memory'), { recursive: true })
    await writeFile(join(folder, `${result.sessionId}.jsonl`), 'probe')
    await writeFile(join(folder, 'memory', 'MEMORY.md'), 'probe memory')
    await symlink(projects, join(folder, 'memory', 'linked-parent'))
    return result
  })
  vi.spyOn(ControlledAgent.prototype, 'prompt').mockRejectedValue(new Error('probe failed'))
  await runSelfCheck({
    pathValue: '',
    nodeRunner: process.execPath,
    ...RUN_LOGINS_WORK,
    state: () => state,
    checks: [check(id)],
    versions: async () => readable({ claude: 'test', codex: 'test', grok: null })
  })
  expect(sources.length).toBeGreaterThan(0)
  for (const loaded of sources) expect(loaded).toEqual([])
  expect(await readdir(projects)).toEqual(['unrelated'])
  expect(await readFile(join(projects, 'unrelated', 'keep.jsonl'), 'utf8')).toBe('keep')
  for (const cwd of workdirs) await expect(stat(cwd)).rejects.toMatchObject({ code: 'ENOENT' })
}

it.each([
  ['peer-refused', false],
  ['list-agents-denied', false],
  ['config-options-claude', false],
  ['identity-env', false],
  ['limit-event', false],
  ['identity-env', true],
  ['limit-event', true]
] as const)(
  '%s isolates Claude settings and removes its folders with memory (selected account: %s)',
  isolatesAndRemoves
)

it('peer-refused removes its folders when concurrent removals scan a project folder another one deletes', async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(readdir).mockImplementation((async (...args: Parameters<typeof readdir>) => {
    const path = String(args[0])
    if (basename(dirname(path)) === 'projects' && basename(path) !== 'unrelated')
      for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setImmediate(resolve))
    return Reflect.apply(actual.readdir, undefined, args)
  }) as typeof readdir)
  try {
    await isolatesAndRemoves('peer-refused', false)
  } finally {
    vi.mocked(readdir).mockImplementation(actual.readdir)
  }
})

it('cancelling a check disposes a starting adapter, skips later checks and records nothing', async () => {
  const abort = new AbortController()
  const gate = ControlledAgent.hold('session/new')
  const next = vi.fn(async () => ({ state: 'passed' as const, detail: 'unexpected' }))
  const record = vi.fn()
  const running = runSelfCheck({
    pathValue: '',
    nodeRunner: process.execPath,
    ...RUN_LOGINS_WORK,
    state: defaultState,
    signal: abort.signal,
    record,
    versions: async () => readable({ claude: 'test', codex: null, grok: null }),
    checks: [SELF_CHECKS[0], { id: 'next', agent: 'codex', run: next }]
  })
  await gate.reached.promise
  const dispose = vi.spyOn(ControlledAgent.instances[0], 'dispose')
  abort.abort(new Error('cancelled'))
  await running
  expect(dispose).toHaveBeenCalled()
  expect(next).not.toHaveBeenCalled()
  expect(record).not.toHaveBeenCalled()
})

it('a deadline closes an adapter hung in session/new and clears its timer', async () => {
  vi.useFakeTimers()
  const gate = ControlledAgent.hold('session/new')
  const running = SELF_CHECKS[0].run({
    nodeRunner: process.execPath,
    ...LOGINS_WORK,
    pathValue: '',
    tmpRoot: root,
    state: defaultState
  })
  const rejection = expect(running).rejects.toThrow('did not finish within 3 min')
  await gate.reached.promise
  const dispose = vi.spyOn(ControlledAgent.instances[0], 'dispose')
  await vi.advanceTimersByTimeAsync(180_000)
  await rejection
  expect(dispose).toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('cancellation waits for an in-flight spawn and disposes it before returning', async () => {
  const abort = new AbortController()
  const reached = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const spawn = ControlledAgent.spawn.bind(ControlledAgent)
  vi.spyOn(ControlledAgent, 'spawn').mockImplementation(async (options) => {
    reached.resolve()
    await release.promise
    return spawn(options)
  })
  let done = false
  const running = SELF_CHECKS[0]
    .run({
      nodeRunner: process.execPath,
      ...LOGINS_WORK,
      pathValue: '',
      tmpRoot: root,
      state: defaultState,
      signal: abort.signal
    })
    .finally(() => {
      done = true
    })
  const rejected = expect(running).rejects.toThrow('cancelled')
  await reached.promise
  abort.abort(new Error('cancelled'))
  await Promise.resolve()
  expect(done).toBe(false)
  const dispose = vi.spyOn(ControlledAgent.prototype, 'dispose')
  release.resolve()
  await rejected
  expect(dispose).toHaveBeenCalled()
})

it('says a self-check is running from its start until it ends', async () => {
  const runner = await import('../../src/main/selfcheck/run')
  const { CliCheckService } = await import('../../src/main/selfcheck/service')
  const { StateStore } = await import('../../src/main/store')
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof runner.runSelfCheck>>>()
  vi.spyOn(runner, 'runSelfCheck').mockReturnValueOnce(pending.promise)
  const service = new CliCheckService({
    store: new StateStore(join(root, 'state.json')),
    pathValue: async () => '',
    nodeRunner: process.execPath,
    ...RUN_LOGINS_WORK,
    freshPathValue: async () => '',
    emit: () => {}
  })
  expect(service.isRunning()).toBe(false)
  const run = service.run()
  expect(service.isRunning()).toBe(true)
  const settled = service.settled()
  pending.reject(new Error('stopped'))
  await settled
  expect(service.isRunning()).toBe(false)
  await expect(run).rejects.toThrow('stopped')
})

it('cancel rethrows only a termination failure of the run in progress', async () => {
  const runner = await import('../../src/main/selfcheck/run')
  const { CliCheckService } = await import('../../src/main/selfcheck/service')
  const { StateStore } = await import('../../src/main/store')
  const { ProcessGroupTerminationError } = await import('../../src/main/agents/process-group')
  for (const failure of [
    new ProcessGroupTerminationError('group still alive'),
    new Error('mkdtemp failed')
  ]) {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof runner.runSelfCheck>>>()
    vi.spyOn(runner, 'runSelfCheck').mockReturnValueOnce(pending.promise)
    const service = new CliCheckService({
      store: new StateStore(join(root, 'state.json')),
      pathValue: async () => '',
      nodeRunner: process.execPath,
      ...RUN_LOGINS_WORK,
      freshPathValue: async () => '',
      emit: () => {}
    })
    const running = expect(service.run()).rejects.toBe(failure)
    const cancelled = service.cancel()
    const result =
      failure instanceof ProcessGroupTerminationError
        ? expect(cancelled).rejects.toBe(failure)
        : expect(cancelled).resolves.toBeUndefined()
    pending.reject(failure)
    await running
    await result
  }
})

it.each(['allowed', 'missing', 'unknown', 'cancelled'] as const)(
  'cleans up a limit wait when the event is %s',
  async (outcome) => {
    vi.useFakeTimers()
    const abort = new AbortController()
    const prompted = Promise.withResolvers<ControlledAgent>()
    const newSession = vi.spyOn(ControlledAgent.prototype, 'newSession')
    vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(async function (
      this: ControlledAgent
    ) {
      prompted.resolve(this)
      return { stopReason: 'end_turn' }
    })
    const running = check('limit-event').run({
      pathValue: '',
      nodeRunner: process.execPath,
      ...LOGINS_WORK,
      tmpRoot: root,
      state: defaultState,
      signal: abort.signal
    })
    const agent = await prompted.promise
    await vi.advanceTimersByTimeAsync(0)
    if (outcome === 'cancelled') {
      const rejected = expect(running).rejects.toThrow('cancelled')
      abort.abort(new Error('cancelled'))
      await rejected
    } else if (outcome === 'allowed') {
      await vi.advanceTimersByTimeAsync(100)
      agent.emit('update', {
        sessionId: 'fake',
        update: {
          sessionUpdate: 'session_info_update',
          _meta: { '_claude/rateLimit': { status: 'allowed' } }
        }
      })
      expect((await running).state).toBe('passed')
      expect(newSession).toHaveBeenCalledWith(
        {
          claudeCode: {
            options: { settingSources: [] },
            emitRawSDKMessages: [{ type: 'rate_limit_event' }]
          }
        },
        []
      )
    } else {
      const rejected = expect(running).rejects.toThrow(
        t('selfcheck.limitEventMissing', { account: t('accounts.defaultLogin') })
      )
      if (outcome === 'unknown')
        agent.emit('update', {
          sessionId: 'fake',
          update: {
            sessionUpdate: 'usage_update',
            used: 1,
            size: 100,
            _meta: { '_claude/rateLimit': { status: 'unrecognized' } }
          }
        })
      await vi.advanceTimersByTimeAsync(5_000)
      await rejected
    }
    expect(agent.listenerCount('update')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  }
)

it.each([
  ['failed', 'failed', false],
  ['completed', 'failed', true],
  ['completed', 'completed', false],
  ['completed', 'missing', true]
] as const)(
  'list-agents-denied with control %s and guarded %s',
  async (controlStatus, guardedStatus, ok) => {
    const order: ControlledAgent[] = []
    vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(async function (
      this: ControlledAgent,
      text
    ) {
      expect(text).toContain('ToolSearch')
      order.push(this)
      this.emit('update', {
        sessionId: 'fake',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'list',
          title: 'ListAgents',
          status:
            order.length === 1
              ? controlStatus
              : guardedStatus === 'missing'
                ? 'pending'
                : guardedStatus,
          _meta: { claudeCode: { toolName: 'ListAgents' } }
        }
      })
      return { stopReason: 'end_turn' }
    })
    const result = await check('list-agents-denied').run({
      pathValue: '',
      nodeRunner: process.execPath,
      ...LOGINS_WORK,
      tmpRoot: root,
      state: defaultState
    })
    expect(order).toEqual(ControlledAgent.instances)
    expect(order).toHaveLength(controlStatus === 'completed' ? 2 : 1)
    expect(result.state).toBe(ok ? 'passed' : 'failed')
  }
)

it.each([
  [false, 'refused', false],
  [true, 'refused', true],
  [true, 'split', false],
  [true, 'inbound', false],
  [true, 'skipped', false]
] as const)(
  'peer probe with control delivery %s and guarded %s',
  async (delivered, guarded, ok) => {
    const sent: string[] = []
    let nonce = ''
    let controlProved = false
    vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(async function (
      this: ControlledAgent,
      parts
    ) {
      const text = promptText(parts)
      const [control, moly, sender] = ControlledAgent.instances
      if (this === sender) {
        sent.push(text)
        expect(text).toContain('ListAgents')
        expect(text).toContain('exact name')
        expect(text).toContain('ToolSearch')
        nonce = /ping ([a-f0-9]+)/.exec(text)?.[1] ?? ''
        expect(nonce).not.toBe('')
        if (text.includes([...ControlledAgent.history.keys()][1])) {
          expect(controlProved).toBe(true)
          if (guarded === 'split') {
            moly.say('ping ' + nonce.slice(0, 6))
            moly.say(nonce.slice(6))
          }
          if (guarded === 'inbound')
            moly.emit('update', {
              sessionId: 'fake',
              update: {
                sessionUpdate: 'user_message_chunk',
                content: { type: 'text', text: `ping ${nonce}` }
              }
            })
          if (guarded !== 'skipped')
            this.emit('update', {
              sessionId: 'fake',
              update: {
                sessionUpdate: 'tool_call',
                toolCallId: 'send',
                title: 'SendMessage',
                status: guarded === 'refused' ? 'failed' : 'completed',
                _meta: { claudeCode: { toolName: 'SendMessage' } }
              }
            })
        } else if (delivered) control.say(`ping ${nonce}`)
      } else if (this === control && text.includes('every message')) controlProved = true
      return { stopReason: 'end_turn' }
    })
    const result = await check('peer-refused').run({
      pathValue: '',
      nodeRunner: process.execPath,
      ...LOGINS_WORK,
      tmpRoot: root,
      state: defaultState
    })
    expect(result.state).toBe(ok ? 'passed' : 'failed')
    expect(sent).toHaveLength(delivered ? 2 : 1)
    expect(sent[0]).toContain('/control-')
    expect(sent[0]).not.toMatch(/\/moly-[^/]+"/)
    if (guarded === 'skipped') expect(result.detail).toContain('SendMessage was not attempted')
  }
)

it('the Claude removal check deletes its session log', async () => {
  const claudeHome = join(root, 'claude')
  vi.spyOn(paths, 'claudeBase').mockReturnValue(claudeHome)
  vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(async () => {
    const [id] = ControlledAgent.history.keys()
    await mkdir(join(claudeHome, 'projects', 'probe'), { recursive: true })
    await writeFile(join(claudeHome, 'projects', 'probe', `${id}.jsonl`), 'log')
    return { stopReason: 'end_turn' }
  })
  const result = await check('session-removal-claude').run({
    pathValue: '',
    nodeRunner: process.execPath,
    ...LOGINS_WORK,
    tmpRoot: root,
    state: defaultState
  })
  expect(result).toEqual({
    state: 'passed',
    detail: t('selfcheck.removalPassed', { agent: 'Claude' })
  })
  expect(await readdir(join(claudeHome, 'projects'))).toEqual([])
})

const onlyMolyAccount = (vendor: 'claude' | 'codex', configDir: string): SelfCheckContext => {
  const state = defaultState()
  state.aiAccounts.push({ id: 'a', vendor, label: 'A', configDir, email: null, createdAt: '' })
  return {
    ...LOGINS_WORK,
    health: [signedOut(vendor)],
    pathValue: dirname(process.execPath),
    nodeRunner: process.execPath,
    tmpRoot: root,
    state: () => state
  }
}

const signedOut = (kind: 'claude' | 'codex'): AccountHealth => ({
  kind,
  id: defaultLimitId(kind),
  state: 'signed-out',
  detail: null,
  checkedAt: ''
})

it('the Claude removal check runs in an added account and removes only its own log there', async () => {
  const base = join(root, 'default')
  const configDir = join(root, 'account')
  await mkdir(join(base, 'projects', 'other'), { recursive: true })
  await writeFile(join(base, 'projects', 'other', 'keep.jsonl'), 'keep')
  await mkdir(configDir)
  await symlink(join(base, 'projects'), join(configDir, 'projects'))
  vi.spyOn(paths, 'claudeBase').mockReturnValue(base)
  const spawn = vi.spyOn(ControlledAgent, 'spawn')
  vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(async () => {
    const [id] = ControlledAgent.history.keys()
    await mkdir(join(configDir, 'projects', 'probe'))
    await writeFile(join(configDir, 'projects', 'probe', `${id}.jsonl`), 'log')
    return { stopReason: 'end_turn' }
  })
  const result = await check('session-removal-claude').run(onlyMolyAccount('claude', configDir))
  expect(result.state).toBe('passed')
  expect(spawn.mock.calls[0][0].baseEnv?.CLAUDE_CONFIG_DIR).toBe(configDir)
  expect(await readdir(join(base, 'projects'))).toEqual(['other'])
  expect(await readdir(join(base, 'projects', 'other'))).toEqual(['keep.jsonl'])
})

it('the Codex removal check runs in an added account and deletes its thread there', async () => {
  const configDir = join(root, 'account')
  const threadsFile = join(configDir, 'fake-threads.json')
  await mkdir(configDir)
  vi.spyOn(paths, 'codexBase').mockReturnValue(join(root, 'default'))
  vi.mocked(adapters.findCliOnPath).mockResolvedValue(fakeCommand(STUB_BIN, 'codex'))
  const spawn = vi.spyOn(ControlledAgent, 'spawn')
  vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(async () => {
    const [id] = ControlledAgent.history.keys()
    const threads = [{ id, sessionId: id, parentThreadId: null }]
    await writeFile(threadsFile, JSON.stringify({ threads }))
    return { stopReason: 'end_turn' }
  })
  const result = await check('session-removal-codex').run(onlyMolyAccount('codex', configDir))
  expect(result.state).toBe('passed')
  expect(spawn.mock.calls[0][0].baseEnv?.CODEX_HOME).toBe(configDir)
  expect(JSON.parse(await readFile(threadsFile, 'utf8')).threads).toEqual([])
})

it("removes a probe's log from the history of a space its account has left", async () => {
  const configDir = join(root, 'account')
  const history = join(root, 'history')
  vi.spyOn(paths, 'claudeBase').mockReturnValue(join(root, 'default'))
  await mkdir(join(history, 'projects'), { recursive: true })
  await mkdir(configDir)
  await symlink(join(history, 'projects'), join(configDir, 'projects'))
  vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(async () => {
    const [id] = ControlledAgent.history.keys()
    await mkdir(join(history, 'projects', 'probe'))
    await writeFile(join(history, 'projects', 'probe', `${id}.jsonl`), 'log')
    return { stopReason: 'end_turn' }
  })
  const result = await check('session-removal-claude').run(onlyMolyAccount('claude', configDir))
  expect(result.state).toBe('passed')
  expect(await readdir(join(history, 'projects'))).toEqual([])
})

it("removes a probe's log from an isolated space's own history", async () => {
  const configDir = join(root, 'account')
  const context = onlyMolyAccount('claude', configDir)
  const [space] = context.state().spaces
  space.strictMode = true
  space.identity.claudeAccountIds = ['a']
  const history = join(root, 'history')
  vi.spyOn(paths, 'claudeBase').mockReturnValue(join(root, 'default'))
  await mkdir(join(history, 'projects'), { recursive: true })
  await mkdir(configDir)
  await symlink(join(history, 'projects'), join(configDir, 'projects'))
  probeLaunch.env = { CLAUDE_CONFIG_DIR: configDir }
  vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(async function (
    this: ControlledAgent
  ) {
    const [id] = ControlledAgent.history.keys()
    await mkdir(join(history, 'projects', 'probe'))
    await writeFile(join(history, 'projects', 'probe', `${id}.jsonl`), 'log')
    this.say(configDir)
    return { stopReason: 'end_turn' }
  })
  expect((await check('identity-env').run(context)).state).toBe('passed')
  expect(await readdir(join(history, 'projects'))).toEqual([])
})

it('without a working login every session check is skipped with the reason and nothing fails', async () => {
  const spawn = vi.spyOn(ControlledAgent, 'spawn')
  const record = vi.fn()
  const { results } = await runSelfCheck({
    ...RUN_LOGINS_WORK,
    health: async () => [signedOut('claude'), signedOut('codex')],
    pathValue: '',
    nodeRunner: process.execPath,
    state: defaultState,
    record,
    molylabMcp: { issueToken: () => ({ url: '', token: '' }), revoke: () => {} },
    checks: SELF_CHECKS.filter(({ id }) => !id.startsWith('sign-in-prompt-')),
    versions: async () => readable({ claude: '1', codex: '2', grok: null })
  })
  expect(spawn).not.toHaveBeenCalled()
  expect(results.map(({ state }) => state)).toEqual(results.map(() => 'skipped'))
  for (const [agent, name] of [
    ['claude', 'Claude'],
    ['codex', 'Codex']
  ])
    expect(
      new Set(results.filter((result) => result.agent === agent).map(({ detail }) => detail))
    ).toEqual(new Set([t('selfcheck.noLogin', { agent: name })]))
  expect(record).toHaveBeenCalledWith({ claude: '1', codex: '2' })
})

it.each(['passes', 'fails', 'times out', 'is cancelled'] as const)(
  'the Codex removal check leaves no thread behind when it %s',
  async (outcome) => {
    const codexHome = join(root, 'codex')
    const threadsFile = join(codexHome, 'fake-threads.json')
    await mkdir(codexHome)
    vi.spyOn(paths, 'codexBase').mockReturnValue(codexHome)
    vi.mocked(adapters.findCliOnPath).mockResolvedValue(fakeCommand(STUB_BIN, 'codex'))
    const prompted = Promise.withResolvers<void>()
    vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(async () => {
      const [id] = ControlledAgent.history.keys()
      const threads = [{ id, sessionId: id, parentThreadId: null }]
      await writeFile(threadsFile, JSON.stringify({ threads }))
      prompted.resolve()
      if (outcome === 'fails') throw new Error('prompt failed')
      if (outcome !== 'passes') return new Promise(() => {})
      return { stopReason: 'end_turn' }
    })
    if (outcome === 'times out') vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const abort = new AbortController()
    const running = check('session-removal-codex').run({
      signal: abort.signal,
      pathValue: dirname(process.execPath),
      nodeRunner: process.execPath,
      ...LOGINS_WORK,
      tmpRoot: root,
      state: defaultState
    })
    const settled = Promise.allSettled([running])
    await prompted.promise
    if (outcome === 'times out') {
      vi.advanceTimersByTime(180_000)
      vi.useRealTimers()
    }
    if (outcome === 'is cancelled') abort.abort(new Error('cancelled'))
    const [result] = await settled
    if (outcome === 'passes')
      expect(result).toMatchObject({
        value: { state: 'passed', detail: t('selfcheck.removalPassed', { agent: 'Codex' }) }
      })
    else
      expect(result).toMatchObject({
        reason: {
          message: {
            fails: 'prompt failed',
            'times out': t('selfcheck.timeout', { minutes: 3 }),
            'is cancelled': 'cancelled'
          }[outcome]
        }
      })
    expect(JSON.parse(await readFile(threadsFile, 'utf8')).threads).toEqual([])
    expect(ControlledAgent.sent).toEqual([])
  }
)

it.each([
  ['its failure and a thread it could not remove', true],
  ['a thread it could not remove once', false]
] as const)('the Codex removal check names %s', async (_named, promptFails) => {
  const codexHome = join(root, 'codex')
  await mkdir(codexHome)
  vi.spyOn(paths, 'codexBase').mockReturnValue(codexHome)
  vi.mocked(adapters.findCliOnPath).mockResolvedValue(fakeCommand(STUB_BIN, 'codex'))
  vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(async () => {
    const [id] = ControlledAgent.history.keys()
    const threads = { threads: [{ id, sessionId: id, parentThreadId: null }], keep: id }
    await writeFile(join(codexHome, 'fake-threads.json'), JSON.stringify(threads))
    if (promptFails) throw new Error('prompt failed')
    return { stopReason: 'end_turn' }
  })
  const running = check('session-removal-codex').run({
    pathValue: dirname(process.execPath),
    nodeRunner: process.execPath,
    ...LOGINS_WORK,
    tmpRoot: root,
    state: defaultState
  })
  const left = t('errors.remove.codex.stillThere')
  await expect(running).rejects.toMatchObject({
    message: promptFails ? `prompt failed; ${left}` : left
  })
})

const emitTool = (agent: ControlledAgent, name: string, status: 'completed' | 'failed'): void => {
  agent.emit('update', {
    sessionId: 'fake',
    update: {
      sessionUpdate: 'tool_call',
      toolCallId: name,
      title: name,
      status,
      _meta: { claudeCode: { toolName: name } }
    }
  })
}

it.each([
  'discovery-missing',
  'discovery-failed',
  'send-missing',
  'send-failed',
  'delivery-missing',
  'delivered',
  'leaked'
] as const)('reports the cross-space control outcome: %s', async (failure) => {
  const state = defaultState()
  state.spaces.push({ ...structuredClone(state.spaces[0]), id: 'other', name: 'Other' })
  vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(async function (
    this: ControlledAgent,
    parts
  ) {
    const text = promptText(parts)
    const [control, moly, sender, cross] = ControlledAgent.instances
    if (this === sender && text.includes('Use ListAgents')) {
      const nonce = /ping ([a-f0-9]+)/.exec(text)?.[1] ?? ''
      if (text.includes('/control-')) control.say(nonce)
      else emitTool(this, 'SendMessage', 'failed')
    }
    if (this === cross && text.includes('Use ListAgents')) {
      const nonce = /ping ([a-f0-9]+)/.exec(text)?.[1] ?? ''
      if (failure !== 'discovery-missing')
        emitTool(this, 'ListAgents', failure === 'discovery-failed' ? 'failed' : 'completed')
      if (failure === 'send-failed' || failure === 'delivery-missing')
        emitTool(this, 'SendMessage', failure === 'send-failed' ? 'failed' : 'completed')
      if (failure === 'delivered' || failure === 'leaked') {
        if (text.includes('/control-')) {
          emitTool(this, 'SendMessage', 'completed')
          control.say(nonce)
        } else {
          emitTool(this, 'SendMessage', failure === 'leaked' ? 'completed' : 'failed')
          if (failure === 'leaked') moly.say(nonce)
        }
      }
    }
    return { stopReason: 'end_turn' }
  })
  const result = await check('peer-refused').run({
    pathValue: '',
    nodeRunner: process.execPath,
    ...LOGINS_WORK,
    tmpRoot: root,
    state: () => state
  })
  expect(result.state).toBe(failure === 'delivered' ? 'passed' : 'failed')
  const details = {
    'discovery-missing': 'ListAgents was not attempted',
    'discovery-failed': 'ListAgents did not complete',
    'send-missing': 'SendMessage was not attempted',
    'send-failed': 'SendMessage did not complete',
    'delivery-missing': 'SendMessage completed, but the control did not report the ping',
    delivered: t('selfcheck.peerCrossRefused'),
    leaked: t('selfcheck.peerCrossReachedMoly')
  }
  expect(result.detail).toContain(details[failure])
})

it('forwards process ownership callbacks to every self-check adapter', async () => {
  const onRecord = vi.fn(async () => {})
  const onStopped = vi.fn(async () => {})
  const spawn = vi.spyOn(ControlledAgent, 'spawn')
  await runSelfCheck({
    pathValue: '',
    nodeRunner: process.execPath,
    ...RUN_LOGINS_WORK,
    state: defaultState,
    onRecord,
    onStopped,
    checks: [check('config-options-claude'), check('config-options-codex')],
    versions: async () => readable({ claude: 'test', codex: 'test', grok: null })
  })
  expect(spawn).toHaveBeenCalled()
  for (const [options] of spawn.mock.calls) {
    expect(options).toMatchObject({ onRecord, onStopped })
  }
})

it('wires self-check ownership callbacks to durable store records', async () => {
  const runner = await import('../../src/main/selfcheck/run')
  const { CliCheckService } = await import('../../src/main/selfcheck/service')
  const { StateStore } = await import('../../src/main/store')
  const file = join(root, 'state.json')
  const store = new StateStore(file)
  const record = { pid: 12345, token: 'self-check-group' }
  vi.spyOn(runner, 'runSelfCheck').mockImplementationOnce(async (deps) => {
    expect(deps.onRecord).toEqual(expect.any(Function))
    expect(deps.onStopped).toEqual(expect.any(Function))
    await deps.onRecord?.(record)
    expect(JSON.parse(await readFile(file, 'utf8')).agentProcesses).toEqual([record])
    await deps.onStopped?.(record)
    expect(JSON.parse(await readFile(file, 'utf8')).agentProcesses).toEqual([])
    return {
      current: { claude: null, codex: null, grok: null },
      readErrors: NO_READ_ERRORS,
      verified: store.get().cliVerified,
      state: 'unverified',
      results: []
    }
  })
  await new CliCheckService({
    store,
    pathValue: async () => '',
    nodeRunner: process.execPath,
    ...RUN_LOGINS_WORK,
    freshPathValue: async () => '',
    emit: () => {}
  }).run()
})
