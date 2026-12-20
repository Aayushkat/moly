import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SessionManager } from '../../src/main/agents/session-manager'
import { PromptImageStash } from '../../src/main/agents/prompt-images'
import { SignInRecoveryController } from '../../src/main/accounts/sign-in-recovery-controller'
import { LimitService } from '../../src/main/limits/limit-service'
import { StateStore } from '../../src/main/store'
import { ControlledAgent } from '../fixtures/controlled-agent'
import { sessionOf, taskOf } from '../fixtures/session'
import type { ChatItem } from '../../src/shared/types'
import { t } from '../../src/renderer/src/strings/t'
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
let renewals: (string | null)[]
let renewal: 'signsIn' | 'leavesRefused' | 'rejected' | 'fails'
let noticed: PromiseWithResolvers<void>
let marked: PromiseWithResolvers<void>
let renewalGate: Promise<void>
let renewalReached: PromiseWithResolvers<void>

function signedOut(id: string): string {
  return join(root, id, 'fake-signed-out')
}

// Stands in for the CLI renewal: 'signsIn' signs the account's folder in again, 'leavesRefused'
// reports success while the agent keeps failing on sign-in.
async function renew(configDir: string | null): Promise<boolean> {
  renewals.push(configDir)
  renewalReached.resolve()
  await renewalGate
  if (renewal === 'fails') throw new Error('renewal refused')
  if (renewal === 'signsIn') await rm(join(configDir ?? '', 'fake-signed-out'), { force: true })
  return renewal !== 'rejected'
}

function turnsEnded(count: number): Promise<void> {
  let left = count
  return new Promise((resolve) => {
    const off = manager.onTurnEnd(() => {
      if (--left > 0) return
      off()
      resolve()
    })
  })
}

async function settled(): Promise<void> {
  await manager.transition('s', async () => {})
}

function sentTexts(): string[] {
  return ControlledAgent.sent.map(({ text }) =>
    text.replace(/^<moly-task-rules>[\s\S]*?<\/moly-task-rules>\n\n/, '')
  )
}

function notices(items: ChatItem[]): ChatItem[] {
  return items.filter((item) => item.kind === 'notice')
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'sign-in-recovery-'))
  vi.stubEnv('MOLY_CLAUDE_BASE', join(root, 'base'))
  ControlledAgent.reset()
  needsSignIn = new Set()
  renewals = []
  renewal = 'signsIn'
  noticed = Promise.withResolvers()
  marked = Promise.withResolvers()
  renewalGate = Promise.resolve()
  renewalReached = Promise.withResolvers()
  store = new StateStore(join(root, 'state.json'))
  for (const id of ['A', 'B']) await mkdir(join(root, id))
  store.update((d) => {
    d.projects.push({
      id: 'project',
      spaceId: d.spaces[0].id,
      name: 'Repo',
      slug: 'repo',
      repoPath: root,
      secrets: [],
      overrides: {}
    })
    d.tasks.push(taskOf('task', { title: 'Fix bug', worktreePath: root }))
    d.sessions.push(sessionOf('s', { taskId: 'task', accountId: 'A' }))
    d.spaces[0].identity.claudeAccountIds = ['A', 'B']
    for (const id of ['A', 'B'])
      d.aiAccounts.push({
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
  manager = new SessionManager({
    nodeRunner: process.execPath,
    agentLogs: { target: async () => null, remove: async () => {} },
    images: new PromptImageStash(join(root, 'prompt-images')),
    isOnline: () => true,
    memoryUsedPct: async () => 0,
    limits,
    store,
    worktreeRoot: root,
    notifier: { notify: () => {} },
    handoffsDir: join(root, 'handoffs'),
    pathValue: async () => '',
    emit: () => {},
    gitEnv: async () => ({}),
    launchDeps: {
      baseEnv: {},
      provision: async () => {},
      hasRemote: async () => true,
      worktreeGitDirs: async () => null,
      repoBaseRef: async () => 'refs/heads/main'
    }
  })
  const notice = manager.notice.bind(manager)
  vi.spyOn(manager, 'notice').mockImplementation((...args) => {
    notice(...args)
    noticed.resolve()
  })
  recovery = new SignInRecoveryController({
    store,
    sessions: manager,
    accounts: {
      needsSignIn: (id) => needsSignIn.has(id),
      markNeedsSignIn: (id) => {
        needsSignIn.add(id)
        marked.resolve()
      }
    },
    limits,
    renew
  })
  manager.onTurnEnd((event) => recovery.onTurnEnd(event))
  await writeFile(signedOut('A'), '')
})

afterEach(async () => {
  await manager.shutdown()
  limits.stop()
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

it('a renewed login restarts the agent process and sends the failed prompt again once', async () => {
  const done = turnsEnded(2)
  await manager.sendPrompt('s', 'fix it')
  await done
  await settled()
  expect(renewals).toEqual([join(root, 'A')])
  expect(ControlledAgent.instances).toHaveLength(2)
  expect(sentTexts()).toEqual(['fix it', 'fix it'])
  expect(store.get().sessions[0]).toMatchObject({ signInWait: null, accountId: 'A' })
  expect(store.get().pendingPrompts).toEqual([])
  expect(needsSignIn).toEqual(new Set())
})

it('a renewed login the restarted agent still refuses moves on without renewing again', async () => {
  renewal = 'leavesRefused'
  const done = turnsEnded(3)
  await manager.sendPrompt('s', 'fix it')
  await done
  await noticed.promise
  await settled()
  expect(renewals).toHaveLength(1)
  expect(recovery.refuses('A')).toBe(true)
  expect(ControlledAgent.instances).toHaveLength(3)
  expect(sentTexts()).toEqual(['fix it', 'fix it', 'fix it'])
  expect(store.get().sessions[0]).toMatchObject({ accountId: 'B', signInWait: null })
})

it.each(['fails', 'rejected'] as const)(
  'a login whose renewal %s moves the session to another signed-in account and continues',
  async (result) => {
    renewal = result
    const done = turnsEnded(2)
    await manager.sendPrompt('s', 'fix it')
    await done
    await noticed.promise
    await settled()
    expect(renewals).toEqual([join(root, 'A')])
    expect(needsSignIn).toEqual(new Set(['A']))
    expect(recovery.refuses('A')).toBe(result === 'rejected')
    expect(store.get().sessions[0]).toMatchObject({ accountId: 'B', signInWait: null })
    expect(sentTexts()).toEqual(['fix it', 'fix it'])
    expect(store.get().pendingPrompts).toEqual([])
    expect(notices(await manager.openSession('s'))).toContainEqual(
      expect.objectContaining({
        text: t('limitPause.signInSwitched', { from: 'A', to: 'B' }),
        signInAccountId: 'A'
      })
    )
  }
)

it('with no other account it asks to sign in and sends the prompt again once signed in', async () => {
  renewal = 'fails'
  needsSignIn.add('B')
  const failed = turnsEnded(1)
  await manager.sendPrompt('s', 'fix it')
  await failed
  await noticed.promise
  await settled()
  expect(store.get().sessions[0]).toMatchObject({ accountId: 'A', signInWait: { accountId: 'A' } })
  expect(notices(await manager.openSession('s'))).toContainEqual(
    expect.objectContaining({
      text: t('limitPause.signInWaiting', { label: 'A' }),
      signInAccountId: 'A'
    })
  )
  renewal = 'signsIn'
  const resent = turnsEnded(1)
  recovery.signedInAgain('A', 'check')
  await resent
  await settled()
  expect(renewals).toHaveLength(2)
  expect(ControlledAgent.instances).toHaveLength(2)
  expect(sentTexts()).toEqual(['fix it', 'fix it'])
  expect(store.get().sessions[0].signInWait).toBeNull()
})

it('a default login that cannot be renewed asks to sign in with its default id on the notice', async () => {
  renewal = 'fails'
  await manager.openSession('s')
  store.update((d) => {
    d.spaces[0].identity.claudeAccountIds = []
    Object.assign(d.sessions[0], { accountId: null, signInWait: { accountId: null } })
  })
  recovery.onTurnEnd({
    sessionId: 's',
    started: true,
    origins: ['user'],
    stopReason: null,
    error: { code: -32000, message: 'Authentication required' },
    finalMessage:
      'Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again.'
  })
  await noticed.promise
  expect(renewals).toEqual([null])
  expect(needsSignIn).toEqual(new Set(['default:claude']))
  expect(notices(await manager.openSession('s'))).toContainEqual(
    expect.objectContaining({ signInAccountId: 'default:claude' })
  )
})

it('a health check the renewal refutes leaves the prompt waiting and the account refused', async () => {
  renewal = 'fails'
  needsSignIn.add('B')
  const failed = turnsEnded(1)
  await manager.sendPrompt('s', 'fix it')
  await failed
  await noticed.promise
  needsSignIn.delete('A')
  marked = Promise.withResolvers()
  renewal = 'rejected'
  recovery.signedInAgain('A', 'check')
  await marked.promise
  await settled()
  expect(needsSignIn.has('A')).toBe(true)
  expect(renewals).toHaveLength(2)
  expect(recovery.refuses('A')).toBe(true)
  expect(sentTexts()).toEqual(['fix it'])
  expect(store.get().sessions[0].signInWait).toEqual({ accountId: 'A' })
})

it('after a resent prompt fails again only a sign-in in Moly sends it once more', async () => {
  renewal = 'leavesRefused'
  needsSignIn.add('B')
  const failed = turnsEnded(2)
  await manager.sendPrompt('s', 'fix it')
  await failed
  await noticed.promise
  await settled()
  expect(sentTexts()).toEqual(['fix it', 'fix it'])
  expect(store.get().sessions[0].signInWait).toEqual({ accountId: 'A' })
  recovery.signedInAgain('A', 'check')
  await settled()
  expect(renewals).toHaveLength(1)
  expect(sentTexts()).toEqual(['fix it', 'fix it'])
  expect(recovery.refuses('A')).toBe(true)
  await rm(signedOut('A'))
  const resent = turnsEnded(1)
  recovery.signedInAgain('A', 'signIn')
  await resent
  await settled()
  expect(renewals).toHaveLength(1)
  expect(sentTexts()).toEqual(['fix it', 'fix it', 'fix it'])
  expect(store.get().sessions[0].signInWait).toBeNull()
  expect(recovery.refuses('A')).toBe(false)
})

it('a health check during the renewal shares it and the prompt is sent again once', async () => {
  const gate = Promise.withResolvers<void>()
  renewalGate = gate.promise
  const done = turnsEnded(2)
  await manager.sendPrompt('s', 'fix it')
  await renewalReached.promise
  recovery.signedInAgain('A', 'check')
  gate.resolve()
  await done
  await settled()
  expect(renewals).toHaveLength(1)
  expect(sentTexts()).toEqual(['fix it', 'fix it'])
})

it('a rejected renewal asks once and stays refused until a sign-in in Moly', async () => {
  renewal = 'rejected'
  needsSignIn.add('B')
  await manager.sendPrompt('s', 'fix it')
  await noticed.promise
  await settled()
  expect(renewals).toHaveLength(1)
  expect(sentTexts()).toEqual(['fix it'])
  expect(needsSignIn.has('A')).toBe(true)
  expect(recovery.refuses('A')).toBe(true)
  expect(store.get().sessions[0].signInWait).toEqual({ accountId: 'A' })
  recovery.signedInAgain('A', 'check')
  await settled()
  expect(renewals).toHaveLength(1)
  expect(sentTexts()).toEqual(['fix it'])
  await rm(signedOut('A'))
  const done = turnsEnded(1)
  recovery.signedInAgain('A', 'signIn')
  await done
  await settled()
  expect(recovery.refuses('A')).toBe(false)
  expect(store.get().sessions[0].signInWait).toBeNull()
})
