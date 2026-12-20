import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Messenger, registerMessagingTools } from '../../src/main/comms/messenger'
import { SessionManager } from '../../src/main/agents/session-manager'
import { PromptImageStash } from '../../src/main/agents/prompt-images'
import { StateStore } from '../../src/main/store'
import { Notifier } from '../../src/main/notifier'
import { sessionOf, taskOf } from '../fixtures/session'
import { MolylabMcp } from '../../src/main/comms/molylab-mcp'
import { LoopbackServer } from '../../src/main/comms/loopback-server'
import type { LaunchDeps } from '../../src/main/launch'
import type { MolylabContext } from '../../src/main/comms/molylab-mcp'
import { fixtureGitEnv, runGit } from '../fixtures/git'
import { fakeAgentCommand } from '../fixtures/fake-agent-command'

let root: string
let store: StateStore
let sessions: SessionManager
let messenger: Messenger
let ctx: MolylabContext
let server: LoopbackServer
let mcp: MolylabMcp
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
      secrets: [],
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
  const launchDeps: Partial<LaunchDeps> = {
    baseEnv: env,
    hasRemote: async () => true,
    worktreeGitDirs: async () => null,
    repoBaseRef: async () => 'refs/heads/main',
    readAccountConfig: async () => ({ file: '', names: [] })
  }
  sessions = new SessionManager({
    nodeRunner: process.execPath,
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
    launchDeps
  })
  vi.stubEnv('MOLY_AGENT_COMMAND', fakeAgentCommand())
  messenger = new Messenger({
    store,
    sessions,
    limits: { snapshot: () => null, exhaustedUntil: () => null }
  })
  server = new LoopbackServer()
  await server.start()
  mcp = new MolylabMcp({ server, store, sessions })
  registerMessagingTools(mcp, messenger)
  launchDeps.molylabMcp = mcp
  ctx = { callerSessionId: 'a', spaceId: store.get().spaces[0].id, linear: false, jira: false }
})
afterEach(async () => {
  messenger?.dispose()
  await sessions?.shutdown()
  await server?.stop()
  vi.restoreAllMocks()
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

it('a Claude wait longer than its default MCP limit finishes as exactly one tool row', async () => {
  const { promise: held, resolve: release } = Promise.withResolvers<void>()
  const { promise: started, resolve: ready } = Promise.withResolvers<void>()
  mcp.registerTool(
    'test_hold',
    {},
    async () => {
      ready()
      await held
      return { answer: 'done' }
    },
    'Hold until released'
  )
  store.update((state) => {
    state.sessions[1].agent = 'claude'
  })
  const helperDone = end('b')
  await sessions.sendPrompt('b', 'MOLY_TOOL test_hold {}')
  await started
  const wait = vi.spyOn(messenger, 'waitFor')
  const callerDone = end('a')
  await sessions.sendPrompt('a', 'CLAUDE_WAIT b 90')
  await vi.waitFor(() => expect(wait).toHaveBeenCalledWith(ctx, { id: 'b', timeoutSec: 90 }))
  release()
  await helperDone
  expect(await callerDone).toContain('"status":"finished"')
  const rows = sessions.transcriptSnapshot('a').filter((item) => item.kind === 'tool')
  expect(rows).toEqual([
    expect.objectContaining({
      title: 'mcp__molylab__wait_for_session',
      toolName: 'mcp__molylab__wait_for_session',
      status: 'completed'
    })
  ])
})
