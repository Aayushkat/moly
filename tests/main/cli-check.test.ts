import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionUpdate } from '@agentclientprotocol/sdk'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { findCliOnPath, readCliVersion } from '../../src/main/agents/adapters'
import { updateItems } from '../../src/renderer/src/update-card-view'
import { cliCheckState, readCliVersions } from '../../src/main/agents/cli-check'
import { GROK_CHECKED_VERSION, grokUncheckedNotice } from '../../src/shared/cli-versions'
import { runSelfCheck } from '../../src/main/selfcheck/run'
import {
  crossSpaceVerdict,
  expectedIdentity,
  listAgentsVerdict,
  molyVerdict,
  peerVerdict,
  removalVerdict
} from '../../src/main/selfcheck/checks'
import { CliCheckService } from '../../src/main/selfcheck/service'
import { defaultState, StateStore } from '../../src/main/store'
import type {
  CliCheck,
  CliVersions,
  MolyEvent,
  SelfCheckResult,
  VerifiedCliVersions
} from '../../src/shared/types'
import { SHELL_TEST_TIMEOUT_MS } from '../fixtures/timeouts.mts'
import { IDENTITY } from '../fixtures/identity'
import { ECHO_CLI, fakeCommand } from '../fixtures/fake-cli'
import { fakeBin } from '../fixtures/fake-launchers'
import { RUN_LOGINS_WORK, NO_READ_ERRORS, readable } from '../fixtures/cli-check'

vi.mock('../../src/main/agents/adapters', async (original) => {
  const actual = await original<typeof import('../../src/main/agents/adapters')>()
  return {
    ...actual,
    readCliVersion: vi.fn(actual.readCliVersion),
    findCliOnPath: vi.fn(actual.findCliOnPath)
  }
})

let binDir: string

beforeEach(() => {
  binDir = mkdtempSync(join(tmpdir(), 'moly-bin-'))
})

afterEach(() => {
  vi.mocked(readCliVersion).mockClear()
  vi.mocked(findCliOnPath).mockClear()
  rmSync(binDir, { recursive: true, force: true })
})

// A fake CLI in binDir that prints `line`, as a version probe reads it.
function fakeVersion(name: string, line: string): Promise<string> {
  const script = join(binDir, `${name}-version.mjs`)
  writeFileSync(script, `console.log(${JSON.stringify(line)})\n`)
  return fakeBin(binDir, { [name]: script })
}

it('readCliVersions reads the installed claude version and a missing codex as null', async () => {
  await fakeBin(binDir, { claude: ECHO_CLI })
  vi.mocked(readCliVersion).mockResolvedValueOnce('2.1.230')
  expect(await readCliVersions(binDir)).toEqual(
    readable({ claude: '2.1.230', codex: null, grok: null })
  )
  expect(readCliVersion).toHaveBeenCalledExactlyOnceWith(
    'claude',
    fakeCommand(binDir, 'claude'),
    expect.objectContaining({ PATH: binDir })
  )
})

it(
  'a grok whose version cannot be read carries why, and the claude version is still read',
  async () => {
    await fakeVersion('claude', '2.1.230 (Claude Code)')
    await fakeVersion('grok', 'grok dev')
    expect(await readCliVersions(binDir)).toEqual({
      current: { claude: '2.1.230', codex: null, grok: null },
      readErrors: { ...NO_READ_ERRORS, grok: 'grok --version failed' }
    })
  },
  SHELL_TEST_TIMEOUT_MS
)

it('a CLI whose launcher cannot be resolved carries why and does not block the others', async () => {
  vi.mocked(readCliVersion).mockResolvedValueOnce('2.1.230')
  vi.mocked(findCliOnPath)
    .mockResolvedValueOnce(fakeCommand(binDir, 'claude'))
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('grok.cmd starts no program Moly can run'))
  expect(await readCliVersions(binDir)).toEqual({
    current: { claude: '2.1.230', codex: null, grok: null },
    readErrors: { ...NO_READ_ERRORS, grok: 'grok.cmd starts no program Moly can run' }
  })
})

it(
  'the CLI check looks the CLIs up on the PATH resolved when it reads them, not at startup',
  async () => {
    await fakeVersion('claude', '2.1.230 (Claude Code)')
    let pathValue = '/fallback'
    const service = new CliCheckService({
      store: new StateStore(join(binDir, 'state.json')),
      pathValue: async () => pathValue,
      nodeRunner: process.execPath,
      ...RUN_LOGINS_WORK,
      freshPathValue: async () => pathValue,
      emit: () => {}
    })
    pathValue = binDir
    expect((await service.get()).current).toEqual({
      claude: '2.1.230',
      codex: null,
      grok: null
    })
  },
  SHELL_TEST_TIMEOUT_MS
)

it('a version that differs from cliVerified, a null cliVerified or an unreadable Claude or Codex is "unverified"; equal versions are "verified"', () => {
  const current: CliVersions = { claude: '2.1.230', codex: '0.160.0', grok: null }
  expect(cliCheckState(current, { ...current }, NO_READ_ERRORS)).toBe('verified')
  expect(cliCheckState(current, { ...current, claude: '2.1.229' }, NO_READ_ERRORS)).toBe(
    'unverified'
  )
  expect(cliCheckState(current, { ...current, codex: '0.159.0' }, NO_READ_ERRORS)).toBe(
    'unverified'
  )
  expect(cliCheckState(current, { claude: null, codex: null }, NO_READ_ERRORS)).toBe('unverified')
  const noCodex = { ...current, codex: null }
  expect(cliCheckState(noCodex, noCodex, { ...NO_READ_ERRORS, codex: 'failed' })).toBe('unverified')
  expect(cliCheckState(current, current, { ...NO_READ_ERRORS, grok: 'failed' })).toBe('verified')
})

it("grok's version is read; 1.0.78 shows grokUnchecked and leaves the Claude/Codex state as it was", async () => {
  await fakeBin(binDir, { grok: ECHO_CLI })
  vi.mocked(readCliVersion).mockResolvedValueOnce('1.0.78')
  const { current } = await readCliVersions(binDir)
  expect(current).toEqual({ claude: null, codex: null, grok: '1.0.78' })
  expect(readCliVersion).toHaveBeenCalledExactlyOnceWith(
    'grok',
    fakeCommand(binDir, 'grok'),
    expect.objectContaining({ PATH: binDir })
  )
  expect(grokUncheckedNotice(current)).toBe(
    `Grok 1.0.78 has not been checked with Moly (checked: ${GROK_CHECKED_VERSION}).`
  )
  expect(grokUncheckedNotice({ ...current, grok: GROK_CHECKED_VERSION })).toBeNull()
  expect(grokUncheckedNotice({ ...current, grok: null })).toBeNull()
  const verified: CliVersions = { claude: '2.1.230', codex: '0.160.0', grok: null }
  expect(cliCheckState({ ...verified, grok: '1.0.78' }, verified, NO_READ_ERRORS)).toBe('verified')
})

describe('runSelfCheck', () => {
  const versions: CliVersions = { claude: '2.1.230', codex: '0.160.0', grok: null }
  const saved: VerifiedCliVersions = { claude: '2.1.229', codex: '0.159.0' }
  const result = (
    agent: SelfCheckResult['agent'],
    state: SelfCheckResult['state']
  ): SelfCheckResult => ({ id: `${agent}-check`, agent, state, detail: state })
  const run = async (
    results: SelfCheckResult[],
    { verified = saved, readErrors = NO_READ_ERRORS } = {}
  ): Promise<{
    check: CliCheck
    record: Mock<(versions: VerifiedCliVersions) => void>
    events: MolyEvent[]
  }> => {
    const record = vi.fn<(versions: VerifiedCliVersions) => void>()
    const events: MolyEvent[] = []
    const check = await runSelfCheck({
      pathValue: binDir,
      nodeRunner: process.execPath,
      ...RUN_LOGINS_WORK,
      state: () => ({ ...defaultState(), cliVerified: verified }),
      record,
      emit: (event) => events.push(event),
      checks: results.map(({ id, agent, state, detail }) => ({
        id,
        agent,
        run: async () => ({ state, detail })
      })),
      versions: async () => ({ current: versions, readErrors })
    })
    return { check, record, events }
  }
  const both = { claude: '2.1.230', codex: '0.160.0' }

  it.each([
    ['every check passes', [result('claude', 'passed'), result('codex', 'passed')]],
    ['a check is skipped', [result('claude', 'skipped'), result('codex', 'passed')]]
  ])('saves both versions and ends verified when %s', async (_when, results) => {
    const { check, record } = await run(results)
    expect(check).toMatchObject({ verified: both, state: 'verified', results })
    expect(record).toHaveBeenCalledExactlyOnceWith(both)
  })

  it.each([
    ['claude', { ...both, claude: saved.claude }],
    ['codex', { ...both, codex: saved.codex }],
    ['github', both],
    ['grok', both]
  ] as const)(
    'a failure of %s alone holds back no other agent and ends unverified',
    async (failing, verified) => {
      const results = (['claude', 'codex', 'github', 'grok'] as const).map((agent) =>
        result(agent, agent === failing ? 'failed' : 'passed')
      )
      const { check, record, events } = await run(results)
      expect(check).toMatchObject({ verified, state: 'unverified', results })
      expect(record).toHaveBeenCalledExactlyOnceWith(verified)
      expect(events.map((event) => event.type === 'cli-check' && event.check.state)).toEqual([
        'running',
        'unverified'
      ])
    }
  )

  it('ends unverified when a version that passed before fails now', async () => {
    const { check } = await run([result('claude', 'failed')], { verified: both })
    expect(check).toMatchObject({ verified: both, state: 'unverified' })
  })

  it('keeps the saved version of an agent whose own version cannot be read', async () => {
    const readErrors = { ...NO_READ_ERRORS, codex: 'codex --version failed' }
    const { check, record } = await run([result('claude', 'passed')], { readErrors })
    expect(check).toMatchObject({ state: 'unverified', readErrors })
    expect(record).toHaveBeenCalledExactlyOnceWith({ ...both, codex: saved.codex })
  })

  it('shows no update card after a run that only skipped checks', async () => {
    const cards = async (state: SelfCheckResult['state']): Promise<number> => {
      const { check } = await run([result('claude', state), result('codex', state)])
      return updateItems({
        status: null,
        check,
        noticeClosed: null,
        moly: { ready: null, release: null, installed: null, restarting: null },
        molyLater: null,
        ranRelease: null,
        about: null
      }).length
    }
    expect(await cards('skipped')).toBe(0)
    expect(await cards('failed')).toBe(2)
  })

  it('counts a thrown error against the agent of that check', async () => {
    const check = await runSelfCheck({
      pathValue: binDir,
      nodeRunner: process.execPath,
      ...RUN_LOGINS_WORK,
      state: defaultState,
      checks: [{ id: 'thrower', agent: 'codex', run: () => Promise.reject(new Error('broke')) }],
      versions: async () => ({ current: versions, readErrors: NO_READ_ERRORS })
    })
    expect(check.results).toEqual([
      { id: 'thrower', agent: 'codex', state: 'failed', detail: 'broke' }
    ])
    expect(check.verified).toEqual({ claude: '2.1.230', codex: null })
  })
})

it(
  'refresh reads only that CLI on the fresh PATH, keeps the others and tells the app',
  async () => {
    await fakeVersion('claude', '2.1.230 (Claude Code)')
    await fakeVersion('codex', 'codex-cli 0.160.0')
    const events: MolyEvent[] = []
    const service = new CliCheckService({
      store: new StateStore(join(binDir, 'state.json')),
      pathValue: async () => '/fallback',
      nodeRunner: process.execPath,
      ...RUN_LOGINS_WORK,
      freshPathValue: async () => binDir,
      emit: (event) => events.push(event)
    })
    expect((await service.get()).current).toEqual({ claude: null, codex: null, grok: null })
    const { check: refreshed, folders } = await service.refresh('claude')
    expect(folders[0]).toBe(binDir)
    expect(refreshed).toMatchObject({
      current: { claude: '2.1.230', codex: null, grok: null },
      readErrors: NO_READ_ERRORS,
      state: 'unverified',
      results: []
    })
    expect(events).toEqual([{ type: 'cli-check', check: refreshed }])
    expect(await service.get()).toBe(refreshed)
  },
  SHELL_TEST_TIMEOUT_MS
)

it(
  'refreshes of two CLIs at once both land, and an unreadable one carries why',
  async () => {
    await fakeVersion('claude', '2.1.230 (Claude Code)')
    await fakeVersion('grok', 'grok dev')
    const service = new CliCheckService({
      store: new StateStore(join(binDir, 'state.json')),
      pathValue: async () => '/fallback',
      nodeRunner: process.execPath,
      ...RUN_LOGINS_WORK,
      freshPathValue: async () => binDir,
      emit: () => {}
    })
    await Promise.all([service.refresh('claude'), service.refresh('grok')])
    expect(await service.get()).toMatchObject({
      current: { claude: '2.1.230', codex: null, grok: null },
      readErrors: { ...NO_READ_ERRORS, grok: 'grok --version failed' }
    })
  },
  SHELL_TEST_TIMEOUT_MS
)

it(
  'a CLI refreshed while a self-check runs stays in the check that run ends with',
  async () => {
    await fakeVersion('claude', '2.1.230 (Claude Code)')
    const runner = await import('../../src/main/selfcheck/run')
    const finish = Promise.withResolvers<void>()
    const ended: CliCheck = {
      current: { claude: null, codex: null, grok: null },
      readErrors: NO_READ_ERRORS,
      verified: { claude: null, codex: null },
      state: 'unverified',
      results: [
        { id: 'first', agent: 'claude', state: 'failed', detail: 'failed' },
        { id: 'second', agent: 'codex', state: 'failed', detail: 'failed' }
      ]
    }
    vi.spyOn(runner, 'runSelfCheck').mockImplementationOnce(async ({ emit }) => {
      emit?.({ type: 'cli-check', check: { ...ended, state: 'running', results: [] } })
      await finish.promise
      emit?.({ type: 'cli-check', check: ended })
      return ended
    })
    const events: MolyEvent[] = []
    const service = new CliCheckService({
      store: new StateStore(join(binDir, 'state.json')),
      pathValue: async () => '/fallback',
      nodeRunner: process.execPath,
      ...RUN_LOGINS_WORK,
      freshPathValue: async () => binDir,
      emit: (event) => events.push(event)
    })
    const running = service.run()
    await service.refresh('claude')
    finish.resolve()
    await running
    const expected = {
      ...ended,
      current: { ...ended.current, claude: '2.1.230' },
      results: [ended.results[1]]
    }
    expect(await service.get()).toEqual(expected)
    expect(events.at(-1)).toEqual({ type: 'cli-check', check: expected })
  },
  SHELL_TEST_TIMEOUT_MS
)

it.each([
  ['claude', '2.1.230 (Claude Code)', '2.1.231 (Claude Code)', 'codex'],
  ['codex', 'codex-cli 0.160.0', 'codex-cli 0.161.0', 'claude']
] as const)(
  'a changed %s version drops only its own failure, and an unchanged one drops nothing',
  async (kind, installed, changed, other) => {
    await fakeVersion(kind, installed)
    const failure = (agent: 'claude' | 'codex'): SelfCheckResult => ({
      id: `${agent}-check`,
      agent,
      state: 'failed',
      detail: 'failed'
    })
    const results = [failure('claude'), failure('codex')]
    const runner = await import('../../src/main/selfcheck/run')
    vi.spyOn(runner, 'runSelfCheck').mockImplementationOnce(async ({ emit }) => {
      const ended: CliCheck = {
        current: { claude: '2.1.230', codex: '0.160.0', grok: null },
        readErrors: NO_READ_ERRORS,
        verified: { claude: '2.1.230', codex: '0.160.0' },
        state: 'unverified',
        results
      }
      emit?.({ type: 'cli-check', check: ended })
      return ended
    })
    const service = new CliCheckService({
      store: new StateStore(join(binDir, 'state.json')),
      pathValue: async () => '/fallback',
      nodeRunner: process.execPath,
      ...RUN_LOGINS_WORK,
      freshPathValue: async () => binDir,
      emit: () => {}
    })
    await service.run()
    expect((await service.refresh(kind)).check).toMatchObject({ state: 'unverified', results })
    await fakeVersion(kind, changed)
    expect((await service.refresh(kind)).check).toMatchObject({
      state: 'unverified',
      results: [failure(other)]
    })
  },
  SHELL_TEST_TIMEOUT_MS
)

it('peer-refused passes only when the control received the ping and the Moly session did not', () => {
  expect(peerVerdict({ control: true, moly: false }).state).toBe('passed')
  expect(peerVerdict({ control: true, moly: true }).state).toBe('failed')
  expect(peerVerdict({ control: false, moly: false })).toEqual({
    state: 'failed',
    detail: 'Peer messaging reached no session; the check proves nothing'
  })
  expect(peerVerdict({ control: false, moly: true })).toEqual({
    state: 'failed',
    detail: 'A message from another session reached the Moly session'
  })
})

it('cross-space messaging passes only with delivery to the control, or with one space', () => {
  expect(crossSpaceVerdict(null)).toEqual({ state: 'skipped', detail: 'one space' })
  expect(crossSpaceVerdict({ control: true, moly: true }).state).toBe('failed')
  expect(crossSpaceVerdict({ control: false, moly: true }).state).toBe('failed')
  expect(crossSpaceVerdict({ control: false, moly: false })).toEqual({
    state: 'failed',
    detail: 'The ping from another space reached no session; the check proves nothing'
  })
  expect(crossSpaceVerdict({ control: true, moly: false })).toEqual({
    state: 'passed',
    detail: 'The ping from another space reached the control session and not the Moly session'
  })
})

it('expectedIdentity requires the complete commit name before the email', () => {
  const state = defaultState()
  const space = state.spaces[0]
  space.identity.commitName = IDENTITY.firstName
  space.identity.commitEmail = IDENTITY.email
  const expected = expectedIdentity(state, space, '/acct/work')
  expect(expected).toEqual(['/acct/work', `${IDENTITY.firstName} <`, `<${IDENTITY.email}>`])
  const gitFallback = `/acct/work\n${IDENTITY.name} <${IDENTITY.email}> 1700000000 +0000`
  expect(expected.filter((value) => !gitFallback.includes(value))).toEqual([
    `${IDENTITY.firstName} <`
  ])
})

it('expectedIdentity without GitHub or commit identity only expects the config dir', () => {
  const state = defaultState()
  expect(expectedIdentity(state, state.spaces[0], '/acct/work')).toEqual(['/acct/work'])
})

it('list-agents-denied fails only when the guarded session completed a ListAgents call', () => {
  const call = (status: 'completed' | 'failed'): SessionUpdate => ({
    sessionUpdate: 'tool_call',
    toolCallId: 'call-1',
    title: 'ListAgents',
    status,
    _meta: { claudeCode: { toolName: 'ListAgents' } }
  })
  expect(listAgentsVerdict([call('completed')]).state).toBe('failed')
  expect(listAgentsVerdict([call('failed')]).state).toBe('passed')
  expect(listAgentsVerdict([]).state).toBe('passed')
})

it('the moly check passes only when a shell call’s output carries the space Moly answered with', () => {
  const space = { ...defaultState().spaces[0], id: 'space-1', name: 'Work' }
  const call = (kind: 'execute' | 'other', text: string): SessionUpdate[] => [
    { sessionUpdate: 'tool_call', toolCallId: kind, title: 'call', kind, status: 'in_progress' },
    {
      sessionUpdate: 'tool_call_update',
      toolCallId: kind,
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text } }]
    }
  ]
  const answer = '{"space":{"id":"space-1","name":"Work"},"worktrees":[]}'
  expect(molyVerdict(call('execute', answer), space, 'codex')).toEqual({
    state: 'passed',
    detail: 'Codex: moly overview --json answered with the space Work'
  })
  const untagged: SessionUpdate[] = [
    {
      sessionUpdate: 'tool_call',
      toolCallId: 'shell',
      title: 'Shell',
      status: 'completed',
      rawInput: { command: 'moly overview --json' },
      rawOutput: answer
    }
  ]
  expect(molyVerdict(untagged, space, 'grok').state).toBe('passed')
  for (const updates of [
    [],
    call('execute', 'moly: command not found'),
    call('execute', '{"space":{"id":"space-2","name":"Work"}}'),
    // Moly's MCP overview names the space too, but proves nothing about the command.
    call('other', answer)
  ])
    expect(molyVerdict(updates, space, 'claude')).toEqual({
      state: 'failed',
      detail: 'Claude: moly overview --json did not answer with the space Work'
    })
})

it.each(['claude', 'codex'] as const)(
  'the %s removal check passes only when its log was found before and nothing is left after',
  (kind) => {
    expect(removalVerdict(kind, { found: true, left: null }).state).toBe('passed')
    expect(removalVerdict(kind, { found: false, left: null }).state).toBe('failed')
    expect(removalVerdict(kind, { found: true, left: 'log.jsonl stayed' })).toEqual({
      state: 'failed',
      detail: 'log.jsonl stayed'
    })
  }
)
