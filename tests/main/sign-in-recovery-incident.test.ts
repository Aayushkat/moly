import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SignInRecoveryController } from '../../src/main/accounts/sign-in-recovery-controller'
import { PromptImageStash } from '../../src/main/agents/prompt-images'
import { SessionManager } from '../../src/main/agents/session-manager'
import { LimitPause } from '../../src/main/limits/limit-pause'
import { LimitService } from '../../src/main/limits/limit-service'
import { SwitchController } from '../../src/main/limits/switch-controller'
import { Notifier } from '../../src/main/notifier'
import { StateStore } from '../../src/main/store'
import type { TurnEnd } from '../../src/shared/types'
import { ControlledAgent } from '../fixtures/controlled-agent'
import { sessionOf, taskOf } from '../fixtures/session'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
vi.mock('../../src/main/agents/acp-session', async () => ({
  AcpSession: (await import('../fixtures/controlled-agent')).ControlledAgent
}))

let root: string
let store: StateStore
let limits: LimitService
let manager: SessionManager
let recovery: SignInRecoveryController
let needsSignIn: Set<string>
let turns: { accountId: string | null; event: TurnEnd }[]
const renew = vi.fn(async () => false)

function completed(sessionId: string): Promise<void> {
  return new Promise((resolve) => {
    const off = manager.onTurnEnd((event) => {
      if (event.sessionId !== sessionId || event.error || event.stopReason !== 'end_turn') return
      off()
      resolve()
    })
  })
}

beforeEach(async () => {
  vi.useFakeTimers({
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
  })
  vi.setSystemTime(new Date('2030-01-01T00:00:00Z'))
  root = await mkdtemp(join(tmpdir(), 'sign-in-incident-'))
  vi.stubEnv('MOLY_CLAUDE_BASE', join(root, 'base'))
  ControlledAgent.reset()
  renew.mockClear()
  needsSignIn = new Set()
  turns = []
  store = new StateStore(join(root, 'state.json'))
  for (const id of ['A', 'B', 'C']) await mkdir(join(root, id))
  await writeFile(join(root, 'A', 'fake-limit'), String((Date.now() + 3_600_000) / 1000))
  await writeFile(join(root, 'B', 'fake-signed-out'), '')
  store.update((draft) => {
    draft.projects.push({
      id: 'project',
      spaceId: draft.spaces[0].id,
      name: 'Repo',
      slug: 'repo',
      repoPath: root,
      secrets: [],
      overrides: {}
    })
    for (const id of ['first', 'second']) {
      draft.tasks.push(taskOf(id, { worktreePath: root }))
      draft.sessions.push(sessionOf(id, { taskId: id, accountId: 'A' }))
    }
    draft.spaces[0].identity.claudeAccountIds = ['A', 'B', 'C']
    for (const id of ['A', 'B', 'C'])
      draft.aiAccounts.push({
        id,
        label: id,
        vendor: 'claude',
        configDir: join(root, id),
        email: null,
        createdAt: ''
      })
  })
  limits = new LimitService({
    store,
    emit: () => {},
    readClaude: async () => ({ ok: true, fiveHour: null, weekly: null }),
    readCodex: async () => ({ ok: true, fiveHour: null, weekly: null })
  })
  const notifier = new Notifier({
    store,
    show: () => {},
    setBadge: () => {},
    isFocused: () => false
  })
  manager = new SessionManager({
    nodeRunner: process.execPath,
    agentLogs: { target: async () => null, remove: async () => {} },
    images: new PromptImageStash(join(root, 'prompt-images')),
    isOnline: () => true,
    memoryUsedPct: async () => 0,
    limits,
    store,
    worktreeRoot: root,
    notifier,
    handoffsDir: join(root, 'handoffs'),
    pathValue: async () => '',
    emit: (event) => notifier.observe(event),
    gitEnv: async () => ({}),
    launchDeps: {
      baseEnv: {},
      provision: async () => {},
      hasRemote: async () => true,
      worktreeGitDirs: async () => null,
      repoBaseRef: async () => 'refs/heads/main'
    }
  })
  const switching = new SwitchController({
    store,
    sessions: manager,
    limits,
    needsSignIn: (id) => needsSignIn.has(id),
    emit: () => {}
  })
  const pause = new LimitPause({
    store,
    sessions: manager,
    limits,
    notifier,
    resumeElsewhere: (id) => switching.resumeElsewhere(id)
  })
  recovery = new SignInRecoveryController({
    store,
    sessions: manager,
    accounts: {
      needsSignIn: (id) => needsSignIn.has(id),
      markNeedsSignIn: (id) => {
        needsSignIn.add(id)
      }
    },
    limits,
    renew
  })
  manager.onTurnEnd((event) => {
    turns.push({
      accountId: store.get().sessions.find(({ id }) => id === event.sessionId)?.accountId ?? null,
      event
    })
  })
  manager.onTurnEnd((event) => pause.onTurnEnd(event))
  manager.onTurnEnd((event) => switching.onTurnEnd(event))
  manager.onTurnEnd((event) => recovery.onTurnEnd(event))
})

afterEach(async () => {
  await manager.shutdown()
  limits.stop()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

it('renews the expired login once after a limit switch, then both sessions continue on C', async () => {
  const switchAccount = vi.spyOn(manager, 'switchAccount')
  const resend = vi.spyOn(manager, 'resendAfterSignIn')
  for (const id of ['B', 'C']) expect(limits.snapshot(id)).toBeNull()

  const firstDone = completed('first')
  await manager.sendPrompt('first', 'package the release')
  await firstDone
  await manager.transition('first', async () => {})

  expect(turns.map(({ accountId }) => accountId)).toEqual(['A', 'B', 'C'])
  expect(turns[0].event.error).toMatchObject({ data: { errorKind: 'rate_limit' } })
  expect(turns[1].event).toMatchObject({
    error: { code: -32000, message: 'Authentication required' },
    finalMessage:
      'Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again.'
  })
  expect(renew.mock.calls).toEqual([[join(root, 'B'), manager.quitSignal]])
  expect(resend).not.toHaveBeenCalled()
  expect(needsSignIn).toEqual(new Set(['B']))
  expect(recovery.refuses('B')).toBe(true)

  const secondDone = completed('second')
  await manager.sendPrompt('second', 'remove deleted partitions')
  await secondDone
  await manager.transition('second', async () => {})

  expect(turns.map(({ accountId, event }) => [event.sessionId, accountId])).toEqual([
    ['first', 'A'],
    ['first', 'B'],
    ['first', 'C'],
    ['second', 'A'],
    ['second', 'C']
  ])
  expect(turns[3].event.error).toMatchObject({ data: { errorKind: 'rate_limit' } })
  expect(switchAccount.mock.calls.map(([id, to]) => [id, to])).toEqual([
    ['first', 'B'],
    ['first', 'C'],
    ['second', 'C']
  ])
  expect(renew).toHaveBeenCalledTimes(1)
  expect(resend).not.toHaveBeenCalled()
  expect(ControlledAgent.sent).toHaveLength(5)
  expect(store.get().pendingPrompts).toEqual([])
  for (const session of store.get().sessions)
    expect(session).toMatchObject({
      accountId: 'C',
      signInWait: null,
      pausedUntil: null,
      limitHit: null
    })
})
