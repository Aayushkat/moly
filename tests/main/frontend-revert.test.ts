import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { PromptImageStash } from '../../src/main/agents/prompt-images'
import { SessionManager } from '../../src/main/agents/session-manager'
import { FrontendBatches } from '../../src/main/frontend/batch'
import { AgentTurns } from '../../src/main/checkpoints/agent-turns'
import { StateStore } from '../../src/main/store'
import type { AgentTurn } from '../../src/shared/checkpoint'
import { ControlledAgent } from '../fixtures/controlled-agent'
import { fixtureGitEnv, runGit } from '../fixtures/git'
import { sessionOf, taskOf } from '../fixtures/session'

vi.mock('../../src/main/agents/acp-session', async (original) => ({
  ...(await original<typeof import('../../src/main/agents/acp-session')>()),
  AcpSession: (await import('../fixtures/controlled-agent')).ControlledAgent
}))

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  ControlledAgent.reset()
})

async function setup(): Promise<{
  store: StateStore
  manager: SessionManager
  turns: AgentTurns
  batches: FrontendBatches
  tree: string
  first: () => Promise<AgentTurn>
  settle: (count: number) => Promise<void>
}> {
  const root = await mkdtemp(join(tmpdir(), 'moly-revert-'))
  const tree = join(root, 'tree')
  await mkdir(tree)
  const env = fixtureGitEnv(root)
  await runGit(env, tree, 'init', '-q')
  await writeFile(join(tree, 'a.txt'), 'before\n')
  await runGit(env, tree, 'add', '.')
  await runGit(env, tree, 'commit', '-qm', 'initial')
  const store = new StateStore(join(root, 'state.json'))
  store.update((draft) => {
    draft.projects.push({
      id: 'project',
      spaceId: draft.spaces[0].id,
      name: 'repo',
      slug: 'repo',
      repoPath: tree,
      secrets: [],
      overrides: {}
    })
    draft.tasks.push(
      taskOf('task', { worktreePath: tree }),
      taskOf('other', { worktreePath: tree })
    )
    draft.sessions.push(
      sessionOf('front', { taskId: 'task' }),
      sessionOf('main', { taskId: 'task' }),
      sessionOf('other-front', { taskId: 'other', frontend: true })
    )
  })
  const manager = new SessionManager({
    nodeRunner: process.execPath,
    agentLogs: { target: async () => null, remove: async () => {} },
    images: new PromptImageStash(join(root, 'images')),
    store,
    notifier: { notify: () => {} },
    emit: () => {},
    handoffsDir: join(root, 'handoffs'),
    worktreeRoot: root,
    pathValue: async () => '',
    gitEnv: async () => env,
    isOnline: () => true,
    memoryUsedPct: async () => 0,
    launchDeps: {
      baseEnv: { HOME: root },
      readSecret: async () => null,
      readAccountConfig: async () => ({ file: join(root, '.claude.json'), names: [] }),
      hasRemote: async () => true,
      repoBaseRef: async () => 'refs/heads/main',
      provision: async () => {}
    }
  })
  const turns = new AgentTurns({
    store,
    sessions: manager,
    checkpointsDir: join(root, 'checkpoints'),
    gitEnv: async () => env
  })
  cleanups.push(async () => {
    await manager.shutdown()
    turns.dispose()
    await store.flush()
    await rm(root, { recursive: true, force: true })
  })
  const batches = new FrontendBatches({
    pins: {
      records: () => [],
      forgetPins: () => {},
      captured: async () => {}
    },
    sessions: manager,
    previews: {
      get: () => ({ url: 'http://127.0.0.1:5173/' }),
      webContentsFor: () => ({ executeJavaScript: async () => ({ width: 800, height: 600 }) })
    },
    worktreeOf: () => tree
  })
  // Opening a session and delivering its first batch takes close to a second alone.
  const SETTLE = { timeout: 10_000 }
  const settle = async (count: number): Promise<void> => {
    await vi.waitFor(() => {
      expect(ControlledAgent.sent).toHaveLength(count)
      expect(store.get().agentTurns.filter(({ endedAt }) => endedAt === null)).toEqual([])
      expect(store.get().sessions.some(({ id }) => manager.isWorking(id))).toBe(false)
    }, SETTLE)
  }
  const first = async (): Promise<AgentTurn> => {
    const gate = ControlledAgent.hold('prompt')
    await batches.sendText('front', 'Change a.txt')
    await gate.reached.promise
    await writeFile(join(tree, 'a.txt'), 'changed\n')
    gate.release.resolve()
    await settle(1)
    const [turn] = store.get().agentTurns
    expect(turn.files.map(({ path }) => path)).toEqual(['a.txt'])
    expect(ControlledAgent.sent[0].text).not.toContain('intentionally reverted')
    return turn
  }
  return { store, manager, turns, batches, tree, first, settle }
}

it('announces a reverted batch by its files once before the next text batch', async () => {
  const s = await setup()
  const turn = await s.first()
  await s.turns.revert('task', turn.id)
  expect(await readFile(join(s.tree, 'a.txt'), 'utf8')).toBe('before\n')
  expect(ControlledAgent.sent).toHaveLength(1)
  await s.batches.sendText('front', 'Make it bigger')
  await s.settle(2)
  const text = ControlledAgent.sent[1].text
  expect(text).toContain(
    'The user intentionally reverted your earlier frontend batch that changed a.txt. Do not restore its changes.'
  )
  expect(text.indexOf('intentionally reverted')).toBeLessThan(text.indexOf('<frontend-batch>'))
  expect(text).toContain('Make it bigger')
  await s.batches.sendText('front', 'Keep going')
  await s.settle(3)
  expect(ControlledAgent.sent[2].text).not.toContain('intentionally reverted')
})

it('announces two reverts once each in the next batch', async () => {
  const s = await setup()
  const first = await s.first()
  const gate = ControlledAgent.hold('prompt')
  await s.batches.sendText('front', 'Create b.txt')
  await gate.reached.promise
  await writeFile(join(s.tree, 'b.txt'), 'second change\n')
  gate.release.resolve()
  await s.settle(2)
  const second = s.store.get().agentTurns[1]
  await s.turns.revert('task', first.id)
  await s.turns.revert('task', second.id)
  await s.batches.sendText('front', 'Keep going')
  await s.settle(3)
  const text = ControlledAgent.sent[2].text
  expect(text.match(/The user intentionally reverted/g)).toHaveLength(2)
  expect(text).toContain('batch that changed a.txt.')
  expect(text).toContain('batch that changed b.txt.')
  await s.batches.sendText('front', 'Continue')
  await s.settle(4)
  expect(ControlledAgent.sent[3].text).not.toContain('intentionally reverted')
})

it('does not report a refused revert', async () => {
  const s = await setup()
  const turn = await s.first()
  await writeFile(join(s.tree, 'a.txt'), 'outside edit\n')
  await expect(s.turns.revert('task', turn.id)).rejects.toThrow('nothing was reverted')
  await s.batches.sendText('front', 'Keep going')
  await s.settle(2)
  expect(ControlledAgent.sent[1].text).not.toContain('intentionally reverted')
})

it('keeps revert context out of the main session and another task', async () => {
  const s = await setup()
  const turn = await s.first()
  await s.turns.revert('task', turn.id)
  await s.manager.sendPrompt('main', 'Continue')
  await s.settle(2)
  await s.manager.sendPrompt('other-front', 'Continue')
  await s.settle(3)
  expect(
    ControlledAgent.sent.slice(1).every(({ text }) => !text.includes('intentionally reverted'))
  ).toBe(true)
})

it('delivers rules as system guidance when an already open session first receives a batch', async () => {
  const s = await setup()
  await s.manager.sendPrompt('front', 'Hello')
  await s.settle(1)
  const load = vi.spyOn(ControlledAgent.prototype, 'loadSession')
  await s.batches.sendText('front', 'Make it bigger')
  await s.settle(2)
  expect(load).toHaveBeenCalledWith(
    expect.any(String),
    expect.anything(),
    expect.any(Array),
    expect.stringContaining('You make visual edits')
  )
  expect(ControlledAgent.sent[1].text).not.toContain('You make visual edits')
})

it('does not announce a sibling session revert even when both send visual batches', async () => {
  const s = await setup()
  const turn = await s.first()
  await s.turns.revert('task', turn.id)
  await s.batches.sendText('main', 'Edit something else')
  await s.settle(2)
  expect(ControlledAgent.sent[1].text).not.toContain('intentionally reverted')
  await s.batches.sendText('front', 'Continue')
  await s.settle(3)
  expect(ControlledAgent.sent[2].text).toContain('intentionally reverted')
  s.turns.reconcile(new Set(['main']))
  await s.batches.sendText('front', 'Continue after restoring the session')
  await s.settle(4)
  expect(ControlledAgent.sent[3].text).toContain('intentionally reverted')
})

it("saves a normal chat's reply under the chat turn it belongs to, apart from frontend work", async () => {
  const s = await setup()
  const gate = ControlledAgent.hold('prompt')
  await s.manager.sendPrompt('main', 'Edit a.txt')
  await gate.reached.promise
  await writeFile(join(s.tree, 'a.txt'), 'main edit\n')
  gate.release.resolve()
  await s.settle(1)
  const prompt = s.manager.transcriptSnapshot('main').find(({ kind }) => kind === 'user')
  const [turn] = s.store.get().agentTurns
  expect(turn).toMatchObject({ id: prompt?.turnId, sessionId: 'main', frontend: false })
  expect(turn.files.map(({ path }) => path)).toEqual(['a.txt'])
})
