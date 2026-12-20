import { t } from '../../src/renderer/src/strings/t'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MessageGuard } from '../../src/main/comms/guard'
import { Messenger, envelope, turnEndReport } from '../../src/main/comms/messenger'
import { SessionManager } from '../../src/main/agents/session-manager'
import { PromptImageStash } from '../../src/main/agents/prompt-images'
import { StateStore } from '../../src/main/store'
import { Notifier } from '../../src/main/notifier'
import { sessionOf, taskOf } from '../fixtures/session'
import { ControlledAgent } from '../fixtures/controlled-agent'
import { fakeMolylabMcp } from '../fixtures/molylab-mcp'
import type { MolylabContext } from '../../src/main/comms/molylab-mcp'
import { fixtureGitEnv, runGit } from '../fixtures/git'

vi.mock('electron', () => ({ app: { getPath: () => '/app/data' } }))

vi.mock('../../src/main/agents/acp-session', async (original) => ({
  ...(await original<typeof import('../../src/main/agents/acp-session')>()),
  AcpSession: (await import('../fixtures/controlled-agent')).ControlledAgent
}))

let root: string
let store: StateStore
let sessions: SessionManager
let messenger: Messenger
let ctx: MolylabContext
let now = 0
let memoryUsedPct = 0
const show = vi.fn()
beforeEach(async () => {
  memoryUsedPct = 0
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
  const notifier = new Notifier({ store, show, setBadge: () => {}, isFocused: () => false })
  sessions = new SessionManager({
    nodeRunner: process.execPath,
    agentLogs: { target: async () => null, remove: async () => {} },
    images: new PromptImageStash(join(root, 'prompt-images')),
    store,
    notifier,
    emit: (e) => notifier.observe(e),
    worktreeRoot: join(root, 'trees'),
    handoffsDir: join(root, 'handoffs'),
    pathValue: async () => '',
    gitEnv: async () => env,
    isOnline: () => true,
    memoryUsedPct: async () => memoryUsedPct,
    skillFlows: async () => [{ id: 'f', name: 'Build', skills: ['alpha'], kind: 'code' as const }],
    launchDeps: {
      baseEnv: env,
      molylabMcp: fakeMolylabMcp(),
      hasRemote: async () => true,
      worktreeGitDirs: async () => null,
      repoBaseRef: async () => 'refs/heads/main',
      readAccountConfig: async () => ({ file: '', names: [] })
    }
  })
  sessions.onTurnEnd((e) => notifier.onTurnEnd(e))
  now = 0
  messenger = new Messenger({
    store,
    sessions,
    now: () => now,
    limits: { snapshot: () => null, exhaustedUntil: () => null }
  })
  ctx = { callerSessionId: 'a', spaceId: store.get().spaces[0].id, linear: false, jira: false }
  show.mockClear()
})
afterEach(async () => {
  messenger?.dispose()
  await sessions?.shutdown()
  ControlledAgent.reset()
  vi.useRealTimers()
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
it('labels informs, shows a notice and carries them on the next prompt', async () => {
  expect(await messenger.send(ctx, { to: 'b', text: 'note', wake: false })).toEqual({
    delivered: true,
    startedTurn: false
  })
  expect(ControlledAgent.instances).toHaveLength(0)
  expect(sessions.transcriptSnapshot('b')).toContainEqual(
    expect.objectContaining({ kind: 'notice', text: expect.stringContaining('note') })
  )
  const done = end('b')
  await sessions.sendPrompt('b', 'hi')
  expect(await done).toBe(
    'echo: ' +
      envelope({ id: 'a', label: 'New session · task', taskTitle: 'task' }, 'note') +
      '\n\nhi'
  )
})
it('wakes idle and busy sessions, limits eight wakes and resets on a human turn', async () => {
  for (let i = 0; i < 8; i++) {
    now += 61_000
    const done = end('b')
    expect(await messenger.send(ctx, { to: 'b', text: `wake ${i}`, wake: true })).toMatchObject({
      delivered: true,
      startedTurn: true
    })
    await done
    await sessions.transition('b', async () => {})
  }
  now += 61_000
  expect(await messenger.send(ctx, { to: 'b', text: 'ninth', wake: true })).toEqual({
    delivered: true,
    reason: 'wake-limit',
    startedTurn: false
  })
  expect(sessions.transcriptSnapshot('b')).toContainEqual(
    expect.objectContaining({
      kind: 'notice',
      text: 'Wake limit reached (8) since your last message; further messages wait for you.'
    })
  )
  const human = end('b')
  await sessions.sendPrompt('b', 'human')
  expect(await human).toContain('ninth')
  await sessions.transition('b', async () => {})
  await sessions.sendPrompt('b', 'HOLD')
  const done = end('b')
  expect(await messenger.send(ctx, { to: 'b', text: 'after hold', wake: true })).toMatchObject({
    startedTurn: false
  })
  ControlledAgent.instances.at(-1)?.release()
  await done
  const next = end('b')
  expect(await next).toContain('after hold')
})
it('guards sender-wide rate and duplicates by destination, with exact expiry', () => {
  const guard = new MessageGuard()
  expect(guard.check('a', 'b', 'same', 0)).toBe('ok')
  expect(guard.check('a', 'b', 'same', 59_000)).toBe('duplicate')
  for (let i = 0; i < 5; i++) expect(guard.check('a', `${i}`, 'same', 0)).toBe('ok')
  expect(guard.check('a', 'z', 'new', 59_999)).toBe('throttled')
  expect(guard.check('a', 'z', 'new', 60_000)).toBe('ok')
  expect(guard.check('a', 'b', 'same', 600_000)).toBe('ok')
})
it('creates tasks in the caller project and informs and notifies the creator on finish', async () => {
  const child = await messenger.createTask(ctx, {
    title: '  Child\n',
    agent: 'codex',
    prompt: 'HOLD'
  })
  expect(store.get().tasks.find((t) => t.id === child.taskId)?.title).toBe('Child')
  expect(store.get().tasks.find((t) => t.id === child.taskId)?.projectId).toBe('p')
  await store.flush()
  const persisted: unknown = JSON.parse(await readFile(join(root, 'state.json'), 'utf8'))
  expect(persisted).toMatchObject({
    tasks: expect.arrayContaining([expect.objectContaining({ id: child.taskId, title: 'Child' })]),
    sessions: expect.arrayContaining([
      expect.objectContaining({ id: child.sessionId, taskId: child.taskId })
    ])
  })
  expect(persisted).not.toHaveProperty('worktrees')

  expect(store.get().sessions.find((s) => s.id === child.sessionId)?.spawnedBySessionId).toBe('a')
  const done = messenger.waitFor(ctx, { id: child.sessionId, timeoutSec: 1 })
  ControlledAgent.instances.at(-1)?.release()
  expect(await done).toEqual({ status: 'finished', finalMessage: 'echo: HOLD' })
  await sessions.transition(child.sessionId, async () => {})
  expect(store.get().pendingPrompts).toContainEqual(
    expect.objectContaining({
      sessionId: 'a',
      startsTurn: false,
      text: expect.stringContaining('finished: echo: HOLD')
    })
  )
  expect(show.mock.calls.map(([n]) => n.type)).toEqual(['spawned'])
})
it('gives sessions an agent starts a copy of the skill flow for new sessions', async () => {
  store.update((s) => {
    s.settings.newSessionSkillFlowId = 'f'
  })
  const task = await messenger.createTask(ctx, { title: 'Child', agent: 'codex', prompt: 'one' })
  const session = await messenger.createSession(ctx, { agent: 'codex', prompt: 'two' })
  for (const id of [task.sessionId, session.sessionId])
    expect(store.get().sessions.find((s) => s.id === id)?.skillFlow).toEqual({
      name: 'Build',
      skills: ['alpha']
    })
  store.update((s) => {
    s.settings.newSessionSkillFlowId = null
  })
  const plain = await messenger.createSession(ctx, { agent: 'codex', prompt: 'three' })
  expect(store.get().sessions.find((s) => s.id === plain.sessionId)?.skillFlow).toBeUndefined()
})
it('applies model and effort before prompting', async () => {
  const child = await messenger.createSession(ctx, {
    agent: 'codex',
    model: 'small',
    effort: 'high',
    prompt: 'HOLD'
  })
  expect(store.get().sessions.find((s) => s.id === child.sessionId)).toMatchObject({
    agent: 'codex',
    taskId: 'task'
  })
  const held = end(child.sessionId)
  ControlledAgent.instances.at(-1)?.release()
  await held
  await sessions.transition(child.sessionId, async () => {})
  const done = end(child.sessionId)
  await sessions.sendPrompt(child.sessionId, 'OPTIONS')
  expect(await done).toBe('model=small effort=high')
})
it('waits return immediately for queued, paused, idle and error; reject self and foreign access', async () => {
  expect(await messenger.waitFor(ctx, { id: 'b', timeoutSec: 1 })).toEqual({
    status: 'idle',
    finalMessage: null
  })
  for (const status of ['queued', 'error'] as const) {
    store.update((s) => {
      s.sessions[1].status = status
    })
    expect(await messenger.waitFor(ctx, { id: 'b', timeoutSec: 1 })).toEqual({
      status,
      finalMessage: null
    })
  }
  store.update((s) => {
    s.sessions[1].pausedUntil = 'later'
  })
  expect(await messenger.waitFor(ctx, { id: 'b', timeoutSec: 1 })).toMatchObject({
    status: 'paused'
  })
  await expect(messenger.waitFor(ctx, { id: 'a', timeoutSec: 1 })).rejects.toThrow(
    'Cannot wait for yourself'
  )
  const foreign = { ...ctx, spaceId: 'other' }
  await expect(messenger.send(foreign, { to: 'b', text: 'x', wake: true })).rejects.toThrow(
    'Session not found'
  )
  await expect(
    messenger.createSession(ctx, { agent: 'codex', taskId: 'missing', prompt: 'x' })
  ).rejects.toThrow('Worktree not found')
})
it("starts no session in the orchestrator's worktree, so only its conversation lives there", async () => {
  store.update((s) => {
    s.tasks.push(taskOf('home', { projectId: 'p', worktreePath: root, orchestratorHome: true }))
  })
  await expect(
    messenger.createSession(ctx, { agent: 'codex', taskId: 'home', prompt: 'x' })
  ).rejects.toThrow(t('comms.orchestratorWorktree'))
  expect(store.get().sessions).toHaveLength(2)
})
it('clamps Codex waits to fifty seconds and cleans up timers', async () => {
  await sessions.sendPrompt('a', 'HOLD')
  vi.useFakeTimers()
  const waiting = messenger.waitFor({ ...ctx, callerSessionId: 'b' }, { id: 'a', timeoutSec: 600 })
  const resolved = vi.fn()
  void waiting.then(resolved)
  await vi.advanceTimersByTimeAsync(49_999)
  expect(resolved).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(await waiting).toEqual({ status: 'timeout', finalMessage: null })
  expect(vi.getTimerCount()).toBe(0)
})

it('waits for idle sessions with a queued turn and disposes outstanding waits', async () => {
  store.update((s) => {
    s.pendingPrompts.push({
      id: 'q',
      sessionId: 'b',
      text: 'work',
      origin: 'spawn',
      images: [],
      fromSessionId: 'a',
      startsTurn: true,
      status: 'queued',
      createdAt: ''
    })
  })
  const done = vi.fn()
  const wait = messenger.waitFor(ctx, { id: 'b', timeoutSec: 600 })
  void wait.then(done)
  await Promise.resolve()
  expect(done).not.toHaveBeenCalled()
  messenger.dispose()
  expect(await wait).toMatchObject({ status: 'timeout' })
})
it('applies one sender budget to messaging and both spawning tools', async () => {
  for (let i = 0; i < 6; i++)
    await messenger.send(ctx, { to: 'b', text: `inform ${i}`, wake: false })
  await expect(
    messenger.createTask(ctx, { title: 'No', agent: 'codex', prompt: 'x' })
  ).rejects.toThrow('Too many messages')
  await expect(messenger.createSession(ctx, { agent: 'codex', prompt: 'x' })).rejects.toThrow(
    'Too many messages'
  )
  expect(store.get().sessions).toHaveLength(2)
})

it('returns queued for a child held back by full memory', async () => {
  memoryUsedPct = 95
  const child = await messenger.createSession(ctx, {
    agent: 'codex',
    prompt: 'work',
    model: 'small',
    effort: 'high'
  })
  const stored = store.get().sessions.find(({ id }) => id === child.sessionId)
  expect(stored?.options).toEqual({ model: 'small', effort: 'high' })
  expect(stored?.accountId).toBeNull()
  expect(child.queued).toBe(true)
  expect(await messenger.waitFor(ctx, { id: child.sessionId, timeoutSec: 600 })).toEqual({
    status: 'queued',
    finalMessage: null
  })
})
it('notifies each spawned turn even when another turn is already queued', async () => {
  const child = await messenger.createSession(ctx, { agent: 'codex', prompt: 'HOLD' })
  await sessions.sendPrompt(child.sessionId, 'HOLD')
  const done = end(child.sessionId)
  ControlledAgent.instances.at(-1)?.release()
  await done
  await sessions.transition(child.sessionId, async () => {})
  expect(show.mock.calls.map(([n]) => n.type)).toEqual(['spawned'])
})

it("a checker's turns reach neither its builder nor a notification", async () => {
  const child = await messenger.createSession(ctx, { agent: 'codex', prompt: 'HOLD' })
  store.update((s) => {
    const session = s.sessions.find(({ id }) => id === child.sessionId)
    if (session) session.checker = { chain: 'a', item: 'W1', step: 'review', reminders: 0 }
  })
  const done = end(child.sessionId)
  ControlledAgent.instances.at(-1)?.release()
  await done
  await sessions.transition(child.sessionId, async () => {})
  expect(store.get().pendingPrompts.filter(({ sessionId }) => sessionId === 'a')).toEqual([])
  expect(show).not.toHaveBeenCalled()
})

it('allows duplicate spawns below the shared per-minute budget', async () => {
  const input = { agent: 'codex' as const, prompt: 'HOLD' }
  await messenger.createSession(ctx, input)
  await messenger.createSession(ctx, input)
  expect(store.get().sessions).toHaveLength(4)
})

it('does not count a send whose enqueue fails', async () => {
  store.update((s) => {
    s.sessions[1].supersededBy = 'a'
  })
  await expect(messenger.send(ctx, { to: 'b', text: 'retry', wake: false })).rejects.toThrow(
    'This session is read-only history.'
  )
  store.update((s) => {
    s.sessions[1].supersededBy = null
  })
  await expect(messenger.send(ctx, { to: 'b', text: 'retry', wake: false })).resolves.toEqual({
    delivered: true,
    startedTurn: false
  })
})

it('rejects slash prompts before creating a task or session', async () => {
  await expect(
    messenger.createSession(ctx, { agent: 'codex', prompt: '/compact' })
  ).rejects.toThrow('A prompt from another session cannot start with "/"')
  await expect(
    messenger.createTask(ctx, { title: 'x', agent: 'codex', prompt: ' /compact' })
  ).rejects.toThrow('A prompt from another session cannot start with "/"')
  expect(store.get().sessions).toHaveLength(2)
  expect(store.get().tasks).toHaveLength(1)
})

it('reports a failed child as stopped and shows only its stopped notification', async () => {
  const child = await messenger.createSession(ctx, { agent: 'codex', prompt: 'ERROR' })
  await sessions.transition(child.sessionId, async () => {})
  const inform = store.get().pendingPrompts.find((p) => p.sessionId === 'a')
  expect(inform?.text).toContain('stopped:')
  expect(inform?.text).not.toContain('finished:')
  expect(show.mock.calls.map(([n]) => n.type)).not.toContain('spawned')
  expect(show.mock.calls.map(([n]) => n.title)).toContain(
    `${store.get().sessions.find((session) => session.id === child.sessionId)?.name} stopped with an error`
  )
})

it('reports a finished child to the creator’s live successor', async () => {
  const child = await messenger.createSession(ctx, { agent: 'codex', prompt: 'HOLD' })
  store.update((s) => {
    s.sessions[0].supersededBy = 'b'
  })
  const done = end(child.sessionId)
  ControlledAgent.instances.at(-1)?.release()
  await done
  await sessions.transition(child.sessionId, async () => {})
  expect(store.get().pendingPrompts).toContainEqual(
    expect.objectContaining({
      sessionId: 'b',
      text: expect.stringContaining('finished: echo: HOLD')
    })
  )
})

it('failed wakes leave all eight deliveries available', async () => {
  store.update((s) => {
    s.sessions[1].supersededBy = 'a'
  })
  for (let i = 0; i < 8; i++) {
    now += 61_000
    await expect(messenger.send(ctx, { to: 'b', text: `failed ${i}`, wake: true })).rejects.toThrow(
      'read-only history'
    )
  }
  store.update((s) => {
    s.sessions[1].supersededBy = null
  })
  for (let i = 0; i < 8; i++) {
    now += 61_000
    const done = end('b')
    expect(await messenger.send(ctx, { to: 'b', text: `delivered ${i}`, wake: true })).toEqual({
      delivered: true,
      startedTurn: true
    })
    await done
    await sessions.transition('b', async () => {})
  }
  now += 61_000
  expect(await messenger.send(ctx, { to: 'b', text: 'limited', wake: true })).toMatchObject({
    reason: 'wake-limit'
  })
})

it.each(['', ' \n\t'])('refuses blank spawn inputs %j before creating resources', async (blank) => {
  await expect(
    messenger.createTask(ctx, { title: blank, agent: 'codex', prompt: 'HOLD' })
  ).rejects.toThrow('Enter a title')
  await expect(
    messenger.createTask(ctx, { title: 'Child', agent: 'codex', prompt: blank })
  ).rejects.toThrow('Enter a prompt before starting a session')
  await expect(messenger.createSession(ctx, { agent: 'codex', prompt: blank })).rejects.toThrow(
    'Enter a prompt before starting a session'
  )
  expect(store.get().tasks).toHaveLength(1)
  expect(store.get().sessions).toHaveLength(2)
  expect(ControlledAgent.instances).toHaveLength(0)
})

it('wake reservations cannot oversubscribe or undo a later human reset', () => {
  const guard = new MessageGuard()
  const release = guard.reserveWake('b')
  expect(release).not.toBeNull()
  for (let i = 1; i < 8; i++) expect(guard.reserveWake('b')).not.toBeNull()
  expect(guard.reserveWake('b')).toBeNull()
  release?.()
  release?.()
  expect(guard.reserveWake('b')).not.toBeNull()
  expect(guard.reserveWake('b')).toBeNull()
  guard.humanPrompted('b')
  for (let i = 0; i < 8; i++) expect(guard.reserveWake('b')).not.toBeNull()
  release?.()
  expect(guard.reserveWake('b')).toBeNull()
})

it('reports a helper task that never started without exposing its account', async () => {
  store.update((s) => {
    s.aiAccounts.push({
      id: 'missing',
      vendor: 'claude',
      label: 'Missing',
      configDir: join(root, 'absent'),
      email: null,
      createdAt: ''
    })
    s.spaces[0].identity.claudeAccountIds = ['missing']
  })
  const reported = new Promise<void>((resolve) => {
    const off = sessions.onTurnEnd((event) => {
      if (
        store.get().sessions.some((s) => s.id === event.sessionId && s.spawnedBySessionId === 'a')
      ) {
        off()
        resolve()
      }
    })
  })
  await expect(
    messenger.createTask(ctx, { title: 'Helper', agent: 'claude', prompt: 'help' })
  ).resolves.toMatchObject({ sessionId: expect.any(String) })
  await reported
  const text = store
    .get()
    .pendingPrompts.filter((p) => p.sessionId === 'a')
    .map((p) => p.text)
    .join('\n')
  expect(text).toContain('could not start')
  expect(text).not.toMatch(/account|Sign in|absent/i)
})

it('keeps a missing helper account folder out of parent messages', async () => {
  store.update((s) => {
    s.aiAccounts.push({
      id: 'missing',
      vendor: 'claude',
      label: 'Missing',
      configDir: join(root, 'absent'),
      email: null,
      createdAt: ''
    })
    s.spaces[0].identity.claudeAccountIds = ['missing']
  })
  await expect(messenger.createSession(ctx, { agent: 'claude', prompt: 'help' })).rejects.toThrow(
    'The helper session could not start.'
  )
  await expect(messenger.createSession(ctx, { agent: 'claude', prompt: 'help' })).rejects.toThrow(
    'The helper session could not start.'
  )
  expect(
    store
      .get()
      .pendingPrompts.filter((p) => p.sessionId === 'a')
      .map((p) => p.text)
      .join('\n')
  ).not.toMatch(/account|Sign in|absent/i)
  const child = store.get().sessions.find((s) => s.spawnedBySessionId === 'a')
  expect(child).toBeDefined()
  expect(
    sessions
      .transcriptSnapshot(child?.id ?? '')
      .some((item) => item.kind === 'notice' && item.text.includes('Account folder is missing'))
  ).toBe(true)
})

it.each(['', ' \t\n', '\u200b\u200c\u200d\u2060\ufeff'])(
  'refuses invisible message and spawn text %j before doing work',
  async (blank) => {
    await expect(messenger.send(ctx, { to: 'b', text: blank, wake: true })).rejects.toThrow(
      'Message text is required.'
    )
    await expect(
      messenger.createTask(ctx, { title: blank, agent: 'codex', prompt: 'work' })
    ).rejects.toThrow('title')
    await expect(
      messenger.createTask(ctx, { title: 'work', agent: 'codex', prompt: blank })
    ).rejects.toThrow('prompt')
    await expect(messenger.createSession(ctx, { agent: 'codex', prompt: blank })).rejects.toThrow(
      'prompt'
    )
    expect(store.get().pendingPrompts).toHaveLength(0)
    expect(ControlledAgent.instances).toHaveLength(0)
  }
)

it('create_session { agent: "grok" } without a Grok account returns "Grok is unavailable in this space." and the text names no account', async () => {
  const sessionsBefore = store.get().sessions.length
  const error = await messenger.createSession(ctx, { agent: 'grok', prompt: 'review' }).then(
    () => null,
    (cause: unknown) => cause
  )
  expect(error).toBeInstanceOf(Error)
  expect((error as Error).message).toBe('Grok is unavailable in this space.')
  expect((error as Error).message).not.toMatch(/account/i)
  expect(store.get().sessions).toHaveLength(sessionsBefore)
})

it("a Grok caller's wait_for_session is capped at 50 s", async () => {
  store.update((s) => {
    s.sessions.push(sessionOf('g', { taskId: 'task', agent: 'grok' }))
  })
  await sessions.sendPrompt('a', 'HOLD')
  vi.useFakeTimers()
  const waiting = messenger.waitFor({ ...ctx, callerSessionId: 'g' }, { id: 'a', timeoutSec: 600 })
  const resolved = vi.fn()
  void waiting.then(resolved)
  await vi.advanceTimersByTimeAsync(49_999)
  expect(resolved).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(await waiting).toEqual({ status: 'timeout', finalMessage: null })
})

it('does not report a child into a cyclic creator successor chain', async () => {
  const child = await messenger.createSession(ctx, { agent: 'codex', prompt: 'HOLD' })
  store.update((state) => {
    state.sessions[0].supersededBy = 'b'
    state.sessions[1].supersededBy = 'a'
  })
  const done = end(child.sessionId)
  ControlledAgent.instances.at(-1)?.release()
  await done
  await sessions.transition(child.sessionId, async () => {})
  expect(
    store.get().pendingPrompts.filter(({ sessionId }) => sessionId === 'a' || sessionId === 'b')
  ).toEqual([])
})

it('does not report intermediate retries to the creator or notify them', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const child = await messenger.createSession(ctx, { agent: 'codex', prompt: 'HOLD' })
  const waiting = messenger.waitFor(ctx, { id: child.sessionId, timeoutSec: 10 })
  const resolved = vi.fn()
  void waiting.then(resolved)
  const ended = end(child.sessionId)
  const agent = ControlledAgent.instances.at(-1)
  if (!agent) throw new Error('Missing agent')
  agent.emit('exit', 3, new Error('Connection reset'))
  await ended
  await sessions.transition(child.sessionId, async () => {})
  expect(store.get().pendingPrompts.filter((p) => p.sessionId === 'a')).toEqual([])
  expect(show).not.toHaveBeenCalled()
  expect(resolved).not.toHaveBeenCalled()
  const completed = end(child.sessionId)
  await vi.advanceTimersByTimeAsync(1000)
  await completed
  expect(await waiting).toMatchObject({ status: 'finished' })
  expect(store.get().pendingPrompts.filter((p) => p.sessionId === 'a')).toHaveLength(1)
  expect(store.get().pendingPrompts.find((p) => p.sessionId === 'a')?.text).toContain('finished:')
})

it('includes connection failure text in a final stopped report', () => {
  expect(
    turnEndReport('Builder', 'a', 'codex', {
      started: true,
      error: new Error('Connection reset'),
      finalMessage: ''
    })
  ).toBe('Builder stopped: Connection reset')
})

it.each(['session', 'task'] as const)('hides freeze refusals when creating a %s', async (kind) => {
  store.update((draft) => {
    draft.spaces[0].identity.codexAccountIds = ['frozen-helper']
    draft.aiAccounts.push({
      id: 'frozen-helper',
      vendor: 'codex',
      label: 'Helper',
      configDir: root,
      email: null,
      createdAt: '',
      freeze: { spaceId: ctx.spaceId, until: null }
    })
  })
  const spawn = (): Promise<unknown> =>
    kind === 'session'
      ? messenger.createSession(ctx, { agent: 'codex', prompt: 'help' })
      : messenger.createTask(ctx, { title: 'Helper', agent: 'codex', prompt: 'help' })
  const expected = t('comms.agentUnavailable', { agent: t('vendor.codex') })
  expect(expected).not.toMatch(/frozen|freeze|account/i)
  await expect(spawn()).rejects.toThrow(expected)
  await expect(spawn()).rejects.toThrow(expected)
  expect(ControlledAgent.sent).toEqual([])
})

it('wakes its creator automatically with all ten helper results', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  for (let i = 0; i < 10; i++) {
    now += 61_000
    const child = await messenger.createSession(ctx, { agent: 'codex', prompt: 'HOLD' })
    const done = end(child.sessionId)
    ControlledAgent.instances.at(-1)?.release()
    await done
    await sessions.transition(child.sessionId, async () => {})
  }
  expect(store.get().pendingPrompts.filter((p) => p.sessionId === 'a')).toHaveLength(10)
  const done = end('a')
  await vi.advanceTimersByTimeAsync(3000)
  const message = await done
  expect(message).toContain('Sessions you started have finished')
  expect(message.match(/finished: echo: HOLD/g)).toHaveLength(20)
})

it('keeps a finish returned by wait_for_session as a rider without waking again', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const child = await messenger.createSession(ctx, { agent: 'codex', prompt: 'HOLD' })
  const waiting = messenger.waitFor(ctx, { id: child.sessionId, timeoutSec: 10 })
  ControlledAgent.instances.at(-1)?.release()
  expect(await waiting).toMatchObject({ status: 'finished' })
  await sessions.transition(child.sessionId, async () => {})
  await vi.advanceTimersByTimeAsync(3000)
  expect(store.get().pendingPrompts.filter((p) => p.sessionId === 'a')).toEqual([
    expect.objectContaining({ startsTurn: false, text: expect.stringContaining('finished:') })
  ])
})

it('wakes the creator when a helper fails', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const child = await messenger.createSession(ctx, { agent: 'codex', prompt: 'ERROR' })
  await sessions.transition(child.sessionId, async () => {})
  const done = end('a')
  await vi.advanceTimersByTimeAsync(3000)
  expect(await done).toContain('stopped:')
})

it.each(['usageLimitExceeded', 'unauthorized'])(
  'does not wake the creator for a helper interrupted by %s',
  async (codexErrorInfo) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const child = await messenger.createSession(ctx, { agent: 'codex', prompt: 'HOLD' })
    const done = end(child.sessionId)
    const agent = ControlledAgent.instances.at(-1)
    if (!agent) throw new Error('Missing agent')
    agent.emit(
      'exit',
      3,
      Object.assign(new Error('private account detail'), {
        data: { codexErrorInfo }
      })
    )
    await done
    await sessions.transition(child.sessionId, async () => {})
    await vi.advanceTimersByTimeAsync(3000)
    const prompts = store.get().pendingPrompts.filter((p) => p.sessionId === 'a')
    expect(prompts.every((p) => !p.startsTurn)).toBe(true)
    expect(prompts.map((p) => p.text).join('\n')).not.toContain('private account detail')
  }
)
