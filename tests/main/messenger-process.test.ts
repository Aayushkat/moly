import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Messenger } from '../../src/main/comms/messenger'
import { SessionManager } from '../../src/main/agents/session-manager'
import { PromptImageStash } from '../../src/main/agents/prompt-images'
import { StateStore } from '../../src/main/store'
import { Notifier } from '../../src/main/notifier'
import { sessionOf, taskOf } from '../fixtures/session'
import { fakeMolylabMcp } from '../fixtures/molylab-mcp'
import type { MolylabContext } from '../../src/main/comms/molylab-mcp'
import { fixtureGitEnv, runGit } from '../fixtures/git'
import { fakeAgentCommand } from '../fixtures/fake-agent-command'

let root: string
let store: StateStore
let sessions: SessionManager
let messenger: Messenger
let ctx: MolylabContext
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'moly-messenger-'))
  const env = fixtureGitEnv(root)
  await runGit(env, root, 'init', '-b', 'main')
  await runGit(env, root, 'commit', '--allow-empty', '-m', 'Initial')
  store = new StateStore(join(root, 'state.json'))
  store.update((s) => {
    s.projects.push({
      id: 'p',
      spaceId: s.spaces[0].id,
      name: 'Repo',
      slug: 'repo',
      repoPath: root,
      overrides: {}
    })
    s.tasks.push(taskOf('task', { projectId: 'p', worktreePath: root }))
    s.sessions.push(
      sessionOf('a', { taskId: 'task' }),
      sessionOf('b', { taskId: 'task', agent: 'codex' })
    )
  })
  const notifier = new Notifier({
    store,
    show: () => {},
    setBadge: () => {},
    isFocused: () => false
  })
  sessions = new SessionManager({
    agentLogs: { target: async () => null, remove: async () => {} },
    images: new PromptImageStash(join(root, 'prompt-images')),
    store,
    notifier,
    emit: (e) => notifier.observe(e),
    worktreeRoot: join(root, 'trees'),
    handoffsDir: join(root, 'handoffs'),
    pathValue: async () => process.env['PATH'] ?? '',
    gitEnv: async () => env,
    isOnline: () => true,
    memoryUsedPct: async () => 0,
    launchDeps: {
      baseEnv: env,
      molylabMcp: fakeMolylabMcp(),
      hasRemote: async () => true,
      worktreeGitDirs: async () => null,
      repoBaseRef: async () => 'refs/heads/main',
      configuredMcpNames: async () => ({ file: '', names: [] })
    }
  })
  vi.stubEnv('MOLY_AGENT_COMMAND', fakeAgentCommand())
  messenger = new Messenger({
    store,
    sessions,
    limits: { snapshot: () => null, exhaustedUntil: () => null }
  })
  ctx = { callerSessionId: 'a', spaceId: store.get().spaces[0].id, linear: false }
})
afterEach(async () => {
  messenger?.dispose()
  await sessions?.shutdown()
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})
function end(id: string): Promise<string> {
  return new Promise((resolve) => {
    const off = sessions.onTurnEnd((e) => {
      if (e.sessionId === id) {
        off()
        resolve(e.finalMessage)
      }
    })
  })
}
it('a spawned reviewer reads the coder’s uncommitted file', async () => {
  const written = end('a')
  await sessions.sendPrompt('a', 'WRITE marker.txt')
  await written
  const next = new Promise<string>((resolve) => {
    const off = sessions.onTurnEnd((e) => {
      if (e.sessionId !== 'a') {
        off()
        resolve(e.finalMessage)
      }
    })
  })
  await messenger.createSession(ctx, {
    agent: 'codex',
    prompt: 'SH cat marker.txt'
  })
  expect(await next).toContain('stdout: marker.txt')
})

it('queues a helper completion for the creator as a message from the helper', async () => {
  const completed = new Promise<string>((resolve) => {
    const off = sessions.onTurnEnd((event) => {
      if (event.sessionId !== 'a') {
        off()
        resolve(event.sessionId)
      }
    })
  })
  const helper = await messenger.createSession(ctx, { agent: 'codex', prompt: 'hi' })
  expect(await completed).toBe(helper.sessionId)
  await sessions.transition(helper.sessionId, async () => {})

  const prompts = store.get().pendingPrompts.filter((prompt) => prompt.sessionId === 'a')
  expect(prompts).toEqual([
    expect.objectContaining({
      origin: 'message',
      fromSessionId: helper.sessionId,
      text: expect.stringContaining('finished: echo: hi')
    })
  ])
})
