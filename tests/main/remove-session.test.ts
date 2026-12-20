import { mkdtemp, mkdir, writeFile, readFile, rm, readdir, lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SessionManager, type SessionManagerDeps } from '../../src/main/agents/session-manager'
import { PromptImageStash } from '../../src/main/agents/prompt-images'
import { StateStore } from '../../src/main/store'
import { ControlledAgent } from '../fixtures/controlled-agent'
import { sessionOf, taskOf } from '../fixtures/session'
import { fixtureGitEnv, runGit } from '../fixtures/git'
import { solidPng } from '../fixtures/png'
import { AcpSession } from '../../src/main/agents/acp-session'
import { Messenger } from '../../src/main/comms/messenger'
import { transferToVendor } from '../../src/main/accounts/switch-account'
import { t } from '../../src/renderer/src/strings/t'
import { deleteCodexThread } from '../../src/main/codex/thread-delete'
import { removeClaudeLog } from '../../src/main/agents/claude-log'
import { claudeHomes } from '../../src/main/agents/agent-log'
import { scopedSession } from '../../src/main/comms/molylab-mcp'
import { expectProcessGone } from '../fixtures/process-state'
import { fakeAgentCommand } from '../fixtures/fake-agent-command'
import { STUB_BIN } from '../fixtures/fake-cli'
import { pathOf } from '../fixtures/platform'

vi.mock('../../src/main/agents/acp-session', async (original) => ({
  ...(await original<typeof import('../../src/main/agents/acp-session')>()),
  AcpSession: {
    spawn: vi.fn(
      (await import('../fixtures/controlled-agent')).ControlledAgent.spawn.bind(
        (await import('../fixtures/controlled-agent')).ControlledAgent
      )
    )
  }
}))
let root: string
let store: StateStore
let images: PromptImageStash
let manager: SessionManager
let logs: SessionManagerDeps['agentLogs']
let gitEnv: NodeJS.ProcessEnv
const id = '12345678-1234-1234-1234-123456789abc'
const session = (): ReturnType<typeof sessionOf> => store.get().sessions[0]
const prompt = (sessionId: string, file?: string): void => {
  store.update((draft) => {
    draft.pendingPrompts.push({
      id: `p-${sessionId}`,
      sessionId,
      text: 'queued',
      images: file ? [{ file, mimeType: 'image/png' }] : [],
      fromSessionId: null,
      startsTurn: false,
      origin: 'message',
      status: 'queued',
      createdAt: ''
    })
  })
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'session-remove-'))
  ControlledAgent.reset()
  gitEnv = fixtureGitEnv(root)
  vi.stubEnv('MOLY_CLAUDE_BASE', join(root, 'base'))
  const repo = join(root, 'repo')
  await mkdir(repo)
  await runGit(gitEnv, repo, 'init', '-b', 'main')
  await writeFile(join(repo, 'file'), 'unchanged')
  await runGit(gitEnv, repo, 'add', '.')
  await runGit(gitEnv, repo, 'commit', '-m', 'Fixture')
  images = new PromptImageStash(join(root, 'images'))
  store = new StateStore(join(root, 'state.json'))
  store.onChange((state) => images.track(state))
  store.update((draft) => {
    draft.projects.push({
      id: 'project',
      spaceId: draft.spaces[0].id,
      name: 'repo',
      slug: 'repo',
      repoPath: repo,
      secrets: [],
      overrides: {}
    })
    draft.tasks.push(taskOf('task', { worktreePath: repo }))
    draft.sessions.push(sessionOf('s', { taskId: 'task', acpSessionId: id }))
  })
  logs = {
    target: vi.fn<SessionManagerDeps['agentLogs']['target']>(async (_state, target) =>
      target.acpSessionId ? { agent: 'claude', id: target.acpSessionId, historyBase: root } : null
    ),
    remove: vi.fn(async (_target, options) => {
      options.deleted()
    })
  }
  manager = new SessionManager({
    nodeRunner: process.execPath,
    store,
    images,
    agentLogs: logs,
    notifier: { notify: () => {} },
    handoffsDir: join(root, 'handoffs'),
    worktreeRoot: root,
    pathValue: async () => process.env['PATH'] ?? '',
    emit: () => {},
    gitEnv: async () => gitEnv,
    launchDeps: {
      baseEnv: gitEnv,
      readSecret: async () => null,
      readAccountConfig: async () => ({ file: join(root, '.claude.json'), names: [] }),
      provision: async () => {}
    },
    isOnline: () => true,
    memoryUsedPct: async () => 0
  })
})
afterEach(async () => {
  await manager.shutdown()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})
it('removes an idle session: adapter gone, then agent log, then handovers, then images, then records and prompts', async () => {
  store.rememberSelection({ spaceId: store.get().spaces[0].id, taskId: 'task', sessionId: 's' })
  await manager.openSession('s')
  const agent = ControlledAgent.instances[0]
  const disposed = vi.spyOn(agent, 'dispose')
  await mkdir(join(root, 'handoffs'))
  const handover = join(root, 'handoffs', 's-1.md')
  await writeFile(handover, 'handover')
  const [image] = await images.save([
    { mimeType: 'image/png', data: solidPng(1, 1).toString('base64') }
  ])
  prompt('s', image.file)
  vi.mocked(logs.remove).mockImplementation(async (_target, o) => {
    expect(disposed).toHaveBeenCalled()
    expect(store.get().sessions[0].removing).toBe(true)
    expect(new StateStore(join(root, 'state.json')).get().sessions[0].removing).toBe(true)
    expect(await lstat(handover)).toBeDefined()
    expect(await lstat(join(root, 'images', image.file))).toBeDefined()
    o.deleted()
  })
  await manager.removeSession('s')
  expect(store.get().sessions).toEqual([])
  expect(store.get().settings.openedSessions).toEqual([])
  expect(store.get().pendingPrompts).toEqual([])
  expect(await readdir(join(root, 'handoffs'))).toEqual([])
  expect(await readdir(join(root, 'images'))).toEqual([])
})
it('removes an errored session that never started without an agent-log call', async () => {
  store.update((draft) => Object.assign(draft.sessions[0], { status: 'error', acpSessionId: null }))
  await manager.removeSession('s')
  expect(logs.remove).not.toHaveBeenCalled()
})
it('refuses during a turn, changing nothing', async () => {
  await manager.sendPrompt('s', 'HOLD')
  vi.mocked(logs.target).mockClear()
  const before = store.get()
  await expect(manager.removeSession('s')).rejects.toThrow('Stop it first')
  expect(store.get()).toEqual(before)
  expect(logs.target).not.toHaveBeenCalled()
})
it('refuses during an idle-time step and changes nothing', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const step = manager.transition('s', async () => {
    entered.resolve()
    await release.promise
  })
  await entered.promise
  const before = store.get()
  await expect(manager.removeSession('s')).rejects.toThrow('Stop it first')
  expect(store.get()).toEqual(before)
  release.resolve()
  await step
})
it('a session removed while it starts is stopped, and the agent log its start stored is removed', async () => {
  const gate = ControlledAgent.hold('session/load')
  const opening = manager.openSession('s')
  await gate.reached.promise
  const removed = manager.removeSession('s')
  await Promise.allSettled([opening, removed])
  expect(store.get().sessions).toEqual([])
  expect(logs.remove).toHaveBeenCalled()
})
it('removes a queued and a paused session and drops the queued start and the pause', async () => {
  store.update((draft) =>
    Object.assign(draft.sessions[0], { status: 'queued', pausedUntil: '2099-01-01' })
  )
  prompt('s')
  await manager.removeSession('s')
  expect(store.get().pendingPrompts).toEqual([])
})
it('a current session takes its previous sessions along', async () => {
  store.update((draft) => {
    draft.sessions.push(
      sessionOf('old', { taskId: 'task', supersededBy: 's' }),
      sessionOf('older', { taskId: 'task', supersededBy: 'old' })
    )
  })
  await manager.removeSession('s')
  expect(store.get().sessions).toEqual([])
})
it('a previous session goes alone: its successor keeps the handover it started from and older ones re-link to the successor', async () => {
  const file = join(root, 'handoffs', 'old-1.md')
  await mkdir(join(root, 'handoffs'))
  await writeFile(file, 'keep')
  store.update((draft) => {
    draft.sessions[0].handoverFile = file
    draft.sessions.push(
      sessionOf('old', { taskId: 'task', supersededBy: 's', handoverFile: file }),
      sessionOf('older', { taskId: 'task', supersededBy: 'old' })
    )
  })
  await manager.removeSession('old')
  expect(store.get().sessions.map(({ id }) => id)).toEqual(['s', 'older'])
  expect(store.get().sessions[1].supersededBy).toBe('s')
  expect(await lstat(file)).toBeDefined()
})
it('keeps the sessions it started with no link and clears prompt origins naming it', async () => {
  store.update((draft) => {
    draft.sessions.push(sessionOf('helper', { taskId: 'task', spawnedBySessionId: 's' }))
  })
  prompt('helper')
  store.update((draft) => {
    draft.pendingPrompts[0].fromSessionId = 's'
  })
  await manager.removeSession('s')
  expect(store.get().sessions[0].spawnedBySessionId).toBeNull()
  expect(store.get().pendingPrompts[0].fromSessionId).toBeNull()
})
it.each(['foreign link', 'codex missing', 'busy first'])(
  'a failure before anything was deleted undoes the mark and leaves the session usable: %s',
  async (message) => {
    vi.mocked(logs.remove).mockRejectedValueOnce(new Error(message))
    await expect(manager.removeSession('s')).rejects.toThrow(message)
    expect(session().removing).toBe(false)
    await manager.openSession('s')
  }
)
it('a failure after a delete keeps every record and the mark, refuses opening, prompting and messaging, and a second Remove finishes', async () => {
  vi.mocked(logs.remove).mockImplementationOnce(async (_t, o) => {
    o.deleted()
    throw new Error('partial')
  })
  prompt('s')
  await expect(manager.removeSession('s')).rejects.toThrow('partial')
  expect(session().removing).toBe(true)
  expect(store.get().pendingPrompts).toHaveLength(1)
  await expect(manager.openSession('s')).rejects.toThrow('did not finish')
  await expect(manager.sendPrompt('s', 'retry')).rejects.toThrow('did not finish')
  expect(() =>
    scopedSession(
      store.get(),
      { callerSessionId: 's', spaceId: store.get().spaces[0].id, linear: false, jira: false },
      's'
    )
  ).toThrow('Session not found')
  await manager.removeSession('s')
  expect(store.get().sessions).toEqual([])
})
it('a failed image delete keeps the mark and the prompts, and a second Remove deletes the images', async () => {
  const [image] = await images.save([
    { mimeType: 'image/png', data: solidPng(1, 1).toString('base64') }
  ])
  prompt('s', image.file)
  vi.spyOn(images, 'delete').mockImplementationOnce(() => {
    throw new Error('image failed')
  })
  await expect(manager.removeSession('s')).rejects.toThrow('image failed')
  expect(session().removing).toBe(true)
  expect(store.get().pendingPrompts).toHaveLength(1)
  await manager.removeSession('s')
  expect(await readdir(join(root, 'images'))).toEqual([])
})
it('a failed final state write keeps the mark and the records and releases the removal', async () => {
  const original = store.update.bind(store)
  vi.spyOn(store, 'update').mockImplementation((mutate) => {
    const probe = structuredClone(store.get())
    mutate(probe)
    if (!probe.sessions.length) throw new Error('disk failed')
    return original(mutate)
  })
  await expect(manager.removeSession('s')).rejects.toThrow('disk failed')
  expect(session().removing).toBe(true)
  vi.mocked(store.update).mockRestore()
  await manager.removeSession('s')
  expect(store.get().sessions).toEqual([])
})
it('a listener that throws after the write does not fail the removal, and the others still run', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const next = vi.fn()
  manager.onRemoved(() => {
    throw new Error('listener')
  })
  manager.onRemoved(next)
  await manager.removeSession('s')
  expect(next).toHaveBeenCalled()
  expect(console.error).toHaveBeenCalled()
})
it('a state listener that throws after committing the records does not fail the removal', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  store.onChange((state) => {
    if (!state.sessions.length) throw new Error('emit failed')
  })
  await manager.removeSession('s')
  expect(store.get().sessions).toEqual([])
})
it('Quit during the Codex step closes the app-server, shutdown waits for it, and the session stays marked', async () => {
  const entered = Promise.withResolvers<void>()
  const stopped = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  vi.mocked(logs.remove).mockImplementationOnce(async (_t, o) => {
    o.deleted()
    entered.resolve()
    await new Promise<void>((resolve) =>
      o.signal.addEventListener('abort', () => resolve(), { once: true })
    )
    await release.promise
    stopped.resolve()
    o.signal.throwIfAborted()
  })
  const removal = manager.removeSession('s')
  const rejected = expect(removal).rejects.toThrow('quitting')
  await entered.promise
  let done = false
  const shutdown = manager.shutdown().then(() => {
    done = true
  })
  await Promise.resolve()
  expect(done).toBe(false)
  release.resolve()
  await stopped.promise
  await rejected
  await shutdown
  expect(session().removing).toBe(true)
})
it('a session left marked by Quit is not resumed or continued at a reset after relaunch, and Remove finishes it', async () => {
  store.update((draft) => {
    draft.sessions[0].removing = true
    draft.sessions[0].status = 'running'
  })
  const handoffsDir = join(root, 'handoffs')
  await mkdir(handoffsDir)
  await expect(
    transferToVendor({ store, sessions: manager, handoffsDir }, 's', 'codex')
  ).rejects.toThrow(t('errors.remove.unfinished'))
  expect(await readdir(handoffsDir)).toEqual([])
  prompt('s')
  store.update((draft) => {
    draft.pendingPrompts[0].status = 'dispatched'
  })
  await manager.resumeAfterLaunch()
  expect(store.get().pendingPrompts[0].text).toBe('queued')
  expect(ControlledAgent.instances).toHaveLength(0)
  await manager.removeSession('s')
  expect(store.get().sessions).toEqual([])
})
it('a failed stop deletes nothing, removes the mark and shows stopFailed', async () => {
  await manager.openSession('s')
  vi.spyOn(ControlledAgent.instances[0], 'dispose').mockRejectedValueOnce(new Error('cannot stop'))
  await expect(manager.removeSession('s')).rejects.toThrow('Could not stop')
  expect(session().removing).toBe(false)
  expect(logs.remove).not.toHaveBeenCalled()
})
it('cleanup and forget refuse a task while one of its sessions is being removed or left marked, also after a relaunch', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  vi.mocked(logs.remove).mockImplementationOnce(async (_t, o) => {
    entered.resolve()
    await release.promise
    o.deleted()
    throw new Error('partial')
  })
  const removing = manager.removeSession('s')
  const rejected = expect(removing).rejects.toThrow('partial')
  await entered.promise
  expect(() => manager.lockTask('task', 'errors.taskForgetting')).toThrow('being removed')
  release.resolve()
  await rejected
  expect(() => manager.lockTask('task', 'errors.taskForgetting')).toThrow(
    'Remove that session first'
  )
})
it("the task's worktree, branch and repository are unchanged", async () => {
  const repo = store.get().tasks[0].worktreePath
  const snapshot = async (): Promise<string[]> =>
    Promise.all([
      runGit(gitEnv, repo, 'status', '--porcelain'),
      runGit(gitEnv, repo, 'rev-parse', 'HEAD'),
      runGit(gitEnv, repo, 'worktree', 'list', '--porcelain'),
      runGit(gitEnv, repo, 'show-ref')
    ])
  const before = await snapshot()
  await manager.removeSession('s')
  expect(await snapshot()).toEqual(before)
})

it('the adapter process group is gone before removing its agent log', async () => {
  const actual = await vi.importActual<typeof import('../../src/main/agents/acp-session')>(
    '../../src/main/agents/acp-session'
  )
  vi.mocked(AcpSession.spawn).mockImplementationOnce(
    actual.AcpSession.spawn.bind(actual.AcpSession)
  )
  vi.stubEnv('MOLY_AGENT_COMMAND', fakeAgentCommand())
  store.update((draft) => {
    draft.sessions[0].acpSessionId = null
  })
  const ended = Promise.withResolvers<string>()
  manager.onTurnEnd((event) => {
    ended.resolve(event.finalMessage)
  })
  await manager.sendPrompt('s', 'PID')
  const text = await ended.promise
  await manager.transition('s', async () => {})
  const pid = Number(/pid:(\d+)/.exec(text)?.[1])
  expect(pid).toBeGreaterThan(0)
  vi.mocked(logs.remove).mockImplementation(async (_t, o) => {
    expectProcessGone(pid)
    o.deleted()
  })
  await manager.removeSession('s')
  expect(logs.remove).toHaveBeenCalledTimes(1)
})
it('refuses during an autonomous cycle and a compaction', async () => {
  await manager.openSession('s')
  const agent = ControlledAgent.instances[0]
  agent.emit('update', {
    sessionId: id,
    update: {
      sessionUpdate: 'async_task_spawned',
      asyncTaskId: 'turn',
      taskType: 'turn',
      name: 'Continue'
    }
  })
  const before = store.get()
  await expect(manager.removeSession('s')).rejects.toThrow('Stop it first')
  expect(store.get()).toEqual(before)
  agent.emit('update', {
    sessionId: id,
    update: { sessionUpdate: 'async_task_state_update', asyncTaskId: 'turn', state: 'completed' }
  })
  await manager.transition('s', async () => {})
  const gate = ControlledAgent.hold('prompt')
  const compacting = manager.compact('s', { mode: 'native' })
  const finished = compacting.catch(() => undefined)
  await gate.reached.promise
  await expect(manager.removeSession('s')).rejects.toThrow('Stop it first')
  gate.release.resolve()
  await finished
})
it('refuses during an account switch', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const switching = manager.whenIdle('s', async () => {
    entered.resolve()
    await release.promise
  })
  await entered.promise
  const before = store.get()
  await expect(manager.removeSession('s')).rejects.toThrow('Stop it first')
  expect(store.get()).toEqual(before)
  release.resolve()
  await switching
  const handoffRelease = Promise.withResolvers<void>()
  const handoff = manager.duringHandoff('s', () => handoffRelease.promise)
  await expect(manager.removeSession('s')).rejects.toThrow('Stop it first')
  expect(store.get()).toEqual(before)
  handoffRelease.resolve()
  await handoff
})
it('refuses a queued prompt that starts before the mark settles, and undoes the mark', async () => {
  const before = store.get()
  store.onChange((state) => {
    if (state.sessions[0]?.removing && state.sessions[0].status === 'idle')
      store.update((draft) => {
        draft.sessions[0].status = 'running'
      })
  })
  await expect(manager.removeSession('s')).rejects.toThrow('Stop it first')
  expect(session().removing).toBe(false)
  expect(store.get().sessions).toHaveLength(before.sessions.length)
  expect(logs.remove).not.toHaveBeenCalled()
  expect(session().status).toBe('running')
})
it('a prompt whose images finish staging during removal is refused before storage', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const save = images.save.bind(images)
  vi.spyOn(images, 'save').mockImplementationOnce(async (input) => {
    entered.resolve()
    await release.promise
    return save(input)
  })
  const sending = manager.sendPrompt('s', 'late', [
    { mimeType: 'image/png', data: solidPng(1, 1).toString('base64') }
  ])
  const refused = expect(sending).rejects.toThrow('being removed')
  await entered.promise
  const removing = manager.removeSession('s')
  release.resolve()
  await refused
  await removing
  expect(store.get().pendingPrompts).toEqual([])
  expect(await readdir(join(root, 'images'))).toEqual([])
})
it('a wait on a removed session ends with Session not found', async () => {
  store.update((draft) => {
    draft.sessions.push(sessionOf('caller', { taskId: 'task' }))
  })
  prompt('s')
  store.update((draft) => {
    draft.pendingPrompts[0].startsTurn = true
  })
  const messenger = new Messenger({
    store,
    sessions: manager,
    limits: { snapshot: () => null, exhaustedUntil: () => null }
  })
  try {
    const waiting = messenger.waitFor(
      { callerSessionId: 'caller', spaceId: store.get().spaces[0].id, linear: false, jira: false },
      { id: 's', timeoutSec: 10 }
    )
    const ended = expect(waiting).rejects.toThrow('Session not found')
    await manager.removeSession('s')
    await ended
  } finally {
    messenger.dispose()
  }
})
it('a first image delete failure without an agent log undoes the mark', async () => {
  store.update((draft) => {
    draft.sessions[0].acpSessionId = null
  })
  vi.spyOn(images, 'delete').mockImplementationOnce(() => {
    throw new Error('image failed')
  })
  await expect(manager.removeSession('s')).rejects.toThrow('image failed')
  expect(session().removing).toBe(false)
})

it('a late spawn whose disposal fails cannot reach any deletion', async () => {
  const spawned = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const original = ControlledAgent.spawn.bind(ControlledAgent)
  vi.mocked(AcpSession.spawn).mockImplementationOnce(async (options) => {
    const agent = await original(options)
    vi.spyOn(agent, 'dispose').mockRejectedValueOnce(new Error('stop refused'))
    spawned.resolve()
    await release.promise
    return agent as unknown as AcpSession
  })
  const opening = manager.openSession('s').catch(() => undefined)
  await spawned.promise
  const removing = manager.removeSession('s')
  const rejected = expect(removing).rejects.toThrow('Could not stop')
  release.resolve()
  await opening
  await rejected
  expect(logs.remove).not.toHaveBeenCalled()
  expect(session().removing).toBe(false)
  await manager.removeSession('s')
  expect(store.get().sessions).toEqual([])
})

it('archiving preserves queued prompts, images and handovers across reload and permits removal', async () => {
  await manager.openSession('s')
  await mkdir(join(root, 'handoffs'))
  const handover = join(root, 'handoffs', 's-1.md')
  await writeFile(handover, 'keep this handover')
  const [image] = await images.save([
    { mimeType: 'image/png', data: solidPng(1, 1).toString('base64') }
  ])
  prompt('s', image.file)
  store.update((draft) => {
    draft.pendingPrompts[0].startsTurn = true
  })
  const queue = store.get().pendingPrompts
  await manager.archiveSession('s')
  const archivedAt = session().archivedAt
  expect(archivedAt).toEqual(expect.any(String))
  expect(store.get().pendingPrompts).toEqual(queue)
  expect(await readFile(handover, 'utf8')).toBe('keep this handover')
  expect(await lstat(join(root, 'images', image.file))).toBeDefined()
  await store.flush()
  const loaded = new StateStore(join(root, 'state.json')).get()
  expect(loaded.sessions[0].archivedAt).toBe(archivedAt)
  expect(loaded.pendingPrompts).toEqual(queue)
  const count = ControlledAgent.instances.length
  await manager.resumeAfterLaunch()
  expect(ControlledAgent.instances).toHaveLength(count)
  expect(store.get().pendingPrompts).toEqual(queue)
  await expect(manager.sendPrompt('s', 'wake')).rejects.toThrow('Restore this session')
  await manager.removeSession('s')
  expect(store.get().sessions).toEqual([])
  expect(await readdir(join(root, 'handoffs'))).toEqual([])
})

it('archive refuses while compaction is pending, even before it starts a turn', async () => {
  const queued = Promise.withResolvers<{ queued: boolean }>()
  vi.spyOn(manager, 'enqueue').mockReturnValueOnce(queued.promise)
  const compact = manager.compact('s').catch((error: unknown) => error)
  try {
    await expect(manager.archiveSession('s')).rejects.toThrow(t('errors.archive.busy'))
    expect(session().archivedAt).toBeNull()
  } finally {
    queued.reject(new Error('Cancelled test compaction'))
    await compact
  }
})

it('archive refuses during a handoff', async () => {
  await manager.duringHandoff('s', async () => {
    await expect(manager.archiveSession('s')).rejects.toThrow(t('errors.archive.busy'))
  })
})

it('a prompt cannot race the adapter release during archive', async () => {
  await manager.openSession('s')
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const agent = ControlledAgent.instances[0]
  const dispose = agent.dispose.bind(agent)
  vi.spyOn(agent, 'dispose').mockImplementationOnce(async () => {
    entered.resolve()
    await release.promise
    await dispose()
  })
  const archiving = manager.archiveSession('s')
  await entered.promise
  try {
    await expect(manager.sendPrompt('s', 'race')).rejects.toThrow('Restore this session')
  } finally {
    release.resolve()
    await archiving
  }
  expect(store.get().pendingPrompts).toEqual([])
  expect(session().archivedAt).not.toBeNull()
})

it('a failed release leaves the session unarchived and its history intact', async () => {
  await manager.openSession('s')
  const before = session().acpSessionId
  vi.spyOn(ControlledAgent.instances[0], 'dispose').mockRejectedValueOnce(new Error('cannot stop'))
  await expect(manager.archiveSession('s')).rejects.toThrow('cannot stop')
  expect(session().archivedAt).toBeNull()
  expect(session().acpSessionId).toBe(before)
  expect(logs.remove).not.toHaveBeenCalled()
})

it.each(['claude', 'codex'] as const)(
  'removes %s data when the task folder is gone',
  async (agent) => {
    const home = join(root, 'agent-home')
    await mkdir(join(home, 'projects', 'gone'), { recursive: true })
    const logPath = join(home, 'projects', 'gone', `${id}.jsonl`)
    await writeFile(logPath, 'log')
    store.update((draft) => {
      draft.sessions[0].agent = agent
      draft.sessions[0].status = 'error'
    })
    await mkdir(join(root, 'handoffs'))
    await writeFile(join(root, 'handoffs', 's-1.md'), 'handover')
    await writeFile(join(root, 'handoffs', 's.digest'), 'digest')
    const [image] = await images.save([
      { mimeType: 'image/png', data: solidPng(1, 1).toString('base64') }
    ])
    prompt('s', image.file)
    await rm(store.get().tasks[0].worktreePath, { recursive: true })
    vi.mocked(logs.target).mockResolvedValue(
      agent === 'claude' ? { agent, id, historyBase: home } : { agent, id, codexHome: home }
    )
    await writeFile(
      join(home, 'fake-threads.json'),
      JSON.stringify({
        threads: [{ id, sessionId: id, parentThreadId: null }]
      })
    )
    vi.mocked(logs.remove).mockImplementation(async (target, options) => {
      if (target.agent === 'claude') {
        await removeClaudeLog(claudeHomes(target.historyBase, []), target.id, options)
        return
      }
      if (target.agent === 'grok') throw new Error('Unexpected Grok target')
      await deleteCodexThread(target, {
        ...options,
        codex: { command: 'codex', args: [] },
        pathValue: pathOf(STUB_BIN, dirname(process.execPath)),
        appVersion: 'test',
        cwd: join(root, 'probe')
      })
    })
    const removed = vi.fn()
    manager.onRemoved(removed)
    await manager.removeSession('s')
    expect(store.get().sessions).toEqual([])
    expect(store.get().pendingPrompts).toEqual([])
    expect(await readdir(join(root, 'handoffs'))).toEqual([])
    expect(await readdir(join(root, 'images'))).toEqual([])
    expect(removed).toHaveBeenCalled()
    expect(ControlledAgent.instances).toEqual([])
    await store.flush()
    const saved = new StateStore(join(root, 'state.json')).get()
    expect(saved.sessions).toEqual([])
    if (agent === 'codex')
      expect(JSON.parse(await readFile(join(home, 'fake-threads.json'), 'utf8')).threads).toEqual(
        []
      )
    else await expect(lstat(logPath)).rejects.toMatchObject({ code: 'ENOENT' })
  }
)

it('clears only this task’s idle previous sessions, deleting their logs and unshared handovers', async () => {
  const shared = join(root, 'handoffs', 'old-1.md')
  const deleted = join(root, 'handoffs', 'archived-1.md')
  await mkdir(join(root, 'handoffs'))
  await writeFile(shared, 'keep')
  await writeFile(deleted, 'delete')
  store.update((draft) => {
    draft.sessions[0].handoverFile = shared
    draft.sessions.push(
      sessionOf('old', {
        taskId: 'task',
        supersededBy: 's',
        acpSessionId: 'old-log',
        handoverFile: shared
      }),
      sessionOf('archived', {
        taskId: 'task',
        archivedAt: '2020-01-01',
        acpSessionId: 'archive-log',
        handoverFile: deleted
      }),
      sessionOf('running', { taskId: 'task', archivedAt: '2020-01-01', status: 'running' }),
      sessionOf('foreign', { taskId: 'other', archivedAt: '2020-01-01' })
    )
  })
  const live = store.get().sessions[0]
  await manager.clearPreviousSessions('task')
  expect(store.get().sessions.map(({ id }) => id)).toEqual(['s', 'running', 'foreign'])
  expect(store.get().sessions[0]).toEqual(live)
  expect(vi.mocked(logs.remove).mock.calls.map(([target]) => target.id)).toEqual([
    'old-log',
    'archive-log'
  ])
  expect(await readFile(shared, 'utf8')).toBe('keep')
  await expect(lstat(deleted)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('expires at the deadline while keeping live, running, transitioning and unexpired sessions', async () => {
  const deadline = '2026-12-14T12:00:00.000Z'
  store.update((draft) => {
    draft.sessions[0].deleteAfter = deadline
    for (const id of ['expired', 'running', 'transitioning', 'later']) {
      draft.sessions.push(
        sessionOf(id, {
          taskId: 'task',
          archivedAt: '2026-11-14',
          deleteAfter: deadline,
          status: id === 'running' ? 'running' : 'idle'
        })
      )
    }
    draft.sessions[4].deleteAfter = '2026-12-15T12:00:00.000Z'
  })
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const step = manager.transition('transitioning', async () => {
    entered.resolve()
    await release.promise
  })
  await entered.promise
  try {
    await manager.expirePreviousSessions(Date.parse(deadline) - 1)
    expect(store.get().sessions).toHaveLength(5)
    await manager.expirePreviousSessions(Date.parse(deadline))
    expect(store.get().sessions.map(({ id }) => id)).toEqual([
      's',
      'running',
      'transitioning',
      'later'
    ])
  } finally {
    release.resolve()
    await step
  }
})

it('expiry skips locked tasks and still deletes expired sessions in other tasks', async () => {
  const deadline = '2026-12-14T12:00:00.000Z'
  store.update((draft) => {
    draft.tasks.push({ ...draft.tasks[0], id: 'other' })
    draft.sessions.push(
      sessionOf('locked', { taskId: 'task', archivedAt: '2026-11-14', deleteAfter: deadline }),
      sessionOf('expired', { taskId: 'other', archivedAt: '2026-11-14', deleteAfter: deadline })
    )
  })
  const lock = manager.lockTask('task', 'cleanup.locked')
  try {
    await expect(manager.clearPreviousSessions('task')).rejects.toThrow(
      'Worktree is being cleaned up'
    )
    await expect(manager.expirePreviousSessions(Date.parse(deadline))).resolves.toBeUndefined()
    expect(store.get().sessions.map(({ id }) => id)).toEqual(['s', 'locked'])
  } finally {
    lock.unlock()
  }
})
it('removes the checks file of a chain with its last session; a successor or an archive keeps it', async () => {
  const work = { chain: 's', items: [], unchecked: [] }
  store.update((draft) => {
    Object.assign(draft.sessions[0], { work, supersededBy: 'next' })
    draft.sessions.push(sessionOf('next', { taskId: 'task', work }))
  })
  await manager.checks.update(
    's',
    () => ({ file: { items: {} }, result: undefined }),
    () => {}
  )
  const files = (): Promise<string[]> => readdir(join(root, 'checks'))
  await manager.removeSession('s')
  expect(await files()).toEqual(['s.json'])
  await manager.archiveSession('next')
  expect(await files()).toEqual(['s.json'])
  await manager.removeSession('next')
  expect(await files()).toEqual([])
})
