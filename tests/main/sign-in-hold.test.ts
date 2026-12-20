import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SessionManager } from '../../src/main/agents/session-manager'
import { PromptImageStash } from '../../src/main/agents/prompt-images'
import { LimitService } from '../../src/main/limits/limit-service'
import { Notifier } from '../../src/main/notifier'
import { StateStore } from '../../src/main/store'
import { ControlledAgent } from '../fixtures/controlled-agent'
import { sessionOf, taskOf } from '../fixtures/session'
import type { ChatItem, TurnEnd } from '../../src/shared/types'
vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
vi.mock('../../src/main/agents/acp-session', async () => ({
  AcpSession: (await import('../fixtures/controlled-agent')).ControlledAgent
}))

let root: string
let store: StateStore
let limits: LimitService
let manager: SessionManager
let turnEnds: TurnEnd[]
const managers: SessionManager[] = []

function makeManager(): SessionManager {
  const notifier = new Notifier({
    store,
    show: () => {},
    setBadge: () => {},
    isFocused: () => false
  })
  const result = new SessionManager({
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
  result.onTurnEnd((event) => {
    turnEnds.push(event)
  })
  managers.push(result)
  return result
}

function turnsEnded(count: number): Promise<void> {
  const target = turnEnds.length + count
  return new Promise((resolve) => {
    const off = manager.onTurnEnd(() => {
      if (turnEnds.length < target) return
      off()
      resolve()
    })
  })
}

async function settled(): Promise<void> {
  await manager.transition('s', async () => {})
}

function signOut(): Promise<void> {
  return writeFile(join(root, 'A', 'fake-signed-out'), '')
}

function signIn(): Promise<void> {
  return rm(join(root, 'A', 'fake-signed-out'))
}

async function failOnSignIn(text: string): Promise<void> {
  await signOut()
  const done = turnsEnded(1)
  await manager.sendPrompt('s', text)
  await done
  await settled()
}

function sentTexts(): string[] {
  return ControlledAgent.sent.map(({ text }) =>
    text.replace(/^<moly-task-rules>[\s\S]*?<\/moly-task-rules>\n\n/, '')
  )
}

function agentLines(items: ChatItem[]): string[] {
  return items.flatMap((item) =>
    item.kind === 'agent'
      ? item.content.flatMap((block) => (block.type === 'text' ? [block.text] : []))
      : []
  )
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'sign-in-hold-'))
  vi.stubEnv('MOLY_CLAUDE_BASE', join(root, 'base'))
  turnEnds = []
  ControlledAgent.reset()
  store = new StateStore(join(root, 'state.json'))
  await mkdir(join(root, 'A'))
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
    d.spaces[0].identity.claudeAccountIds = ['A']
    d.aiAccounts.push({
      id: 'A',
      label: 'A',
      vendor: 'claude',
      configDir: join(root, 'A'),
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
  manager = makeManager()
})

afterEach(async () => {
  for (const item of managers.splice(0)) await item.shutdown()
  limits.stop()
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

it('a turn that fails on sign-in keeps its prompt queued, holds dispatch and is not final', async () => {
  await failOnSignIn('fix it')
  const banner =
    'Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again.'
  expect(turnEnds.at(-1)).toMatchObject({
    retrying: true,
    error: { code: -32000, message: 'Authentication required' },
    finalMessage: banner
  })
  expect(agentLines(await manager.openSession('s'))).toContain(banner)
  expect(store.get().sessions[0]).toMatchObject({
    signInWait: { accountId: 'A' },
    status: 'queued'
  })
  expect(store.get().pendingPrompts).toMatchObject([{ text: 'fix it', status: 'queued' }])
  await signIn()
  await settled()
  expect(sentTexts()).toEqual(['fix it'])
})

it('resending after a renewed sign-in restarts the agent process and sends the prompt once', async () => {
  await failOnSignIn('fix it')
  await signIn()
  const done = turnsEnded(1)
  await manager.resendAfterSignIn('s', { restart: true })
  await done
  await settled()
  expect(ControlledAgent.instances).toHaveLength(2)
  expect(sentTexts()).toEqual(['fix it', 'fix it'])
  expect(turnEnds.at(-1)).toMatchObject({ retrying: false, error: null })
  expect(store.get().sessions[0].signInWait).toBeNull()
  expect(store.get().pendingPrompts).toEqual([])
  expect(agentLines(await manager.openSession('s'))).toContain('echo: fix it')
})

it('a prompt the author types while held goes first and the held prompt follows it', async () => {
  await failOnSignIn('fix it')
  await signIn()
  const done = turnsEnded(2)
  await manager.sendPrompt('s', 'look first')
  await done
  await settled()
  expect(sentTexts()).toEqual(['fix it', 'look first', 'fix it'])
  expect(ControlledAgent.instances).toHaveLength(2)
  expect(store.get().sessions[0].signInWait).toBeNull()
})

it('the wait survives an app restart', async () => {
  await failOnSignIn('fix it')
  await signIn()
  await manager.shutdown()
  manager = makeManager()
  await manager.resumeAfterLaunch()
  await settled()
  expect(sentTexts()).toEqual(['fix it'])
  expect(store.get().sessions[0].signInWait).toEqual({ accountId: 'A' })
  const done = turnsEnded(1)
  await manager.resendAfterSignIn('s', { restart: false })
  await done
  expect(sentTexts()).toEqual(['fix it', 'fix it'])
})

it('stopping the session ends the wait and keeps the prompt for the author', async () => {
  await failOnSignIn('fix it')
  await manager.cancel('s')
  await settled()
  expect(sentTexts()).toEqual(['fix it'])
  expect(store.get().sessions[0]).toMatchObject({ signInWait: null, status: 'idle' })
  expect(store.get().pendingPrompts).toMatchObject([{ text: 'fix it', status: 'queued' }])
})

it('deleting the held prompt ends the wait', async () => {
  await failOnSignIn('fix it')
  await manager.deletePrompt('s', store.get().pendingPrompts[0].id)
  await settled()
  expect(store.get().sessions[0]).toMatchObject({ signInWait: null, status: 'idle' })
  expect(store.get().pendingPrompts).toEqual([])
})
