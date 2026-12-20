import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import {
  memoryVerdict,
  parseVmStat,
  memorySnapshot,
  snapshotOf,
  usedPctOf,
  MEMORY_RECHECK_MS
} from '../../src/main/agents/start-gate'
import { memoryFull } from '../../src/shared/core-budget'
import { sessionsKeepAwake } from '../../src/main/keep-awake'
import { StateStore } from '../../src/main/store'
import { SessionManager, type SessionManagerDeps } from '../../src/main/agents/session-manager'
import { PromptImageStash } from '../../src/main/agents/prompt-images'
import { Transcript } from '../../src/main/agents/transcript'
import { ControlledAgent } from '../fixtures/controlled-agent'
import { sessionOf, taskOf } from '../fixtures/session'
import type { MolyEvent } from '../../src/shared/types'

vi.mock('../../src/main/agents/acp-session', async (original) => ({
  ...(await original<typeof import('../../src/main/agents/acp-session')>()),
  AcpSession: (await import('../fixtures/controlled-agent')).ControlledAgent
}))
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  ControlledAgent.reset()
  vi.useRealTimers()
})

it('parses captured vm_stat output, rejecting unreadable output', async () => {
  expect(parseVmStat(await readFile('tests/fixtures/vm-stat.txt', 'utf8'))).toBe(
    (12087 + 410048 + 10931 + 5025) * 16384
  )
  expect(parseVmStat('unreadable')).toBeNull()
})

it('refuses only full or nearly full memory and admits an unknown reading', () => {
  expect(memoryVerdict(95.7)).toEqual({ ok: false, reason: 'Memory is 95% full.' })
  expect(memoryVerdict(94.9)).toEqual({ ok: true })
  expect(memoryVerdict(null)).toEqual({ ok: true })
})

async function fixture(readUsedPct?: () => Promise<number | null>): Promise<{
  store: StateStore
  manager: SessionManager
  events: MolyEvent[]
  relaunch: () => Promise<void>
  usedPct: (value: number | null) => void
}> {
  const root = await mkdtemp(join(tmpdir(), 'moly-gate-'))
  let store = new StateStore(join(root, 'state.json'))
  store.update((draft) => {
    draft.projects.push({
      id: 'project',
      spaceId: draft.spaces[0].id,
      name: 'repo',
      slug: 'repo',
      repoPath: root,
      secrets: [],
      overrides: {}
    })
    draft.tasks.push(taskOf('task', { worktreePath: root }))
    draft.sessions.push(sessionOf('a', { taskId: 'task' }), sessionOf('b', { taskId: 'task' }))
  })
  let usedPct: number | null = 0
  const events: MolyEvent[] = []
  const deps: SessionManagerDeps = {
    nodeRunner: process.execPath,
    agentLogs: { target: async () => null, remove: async () => {} },
    images: new PromptImageStash(join(root, 'prompt-images')),
    store,
    notifier: { notify: () => {} },
    emit: (event) => {
      events.push(event)
    },
    handoffsDir: join(root, 'handoffs'),
    worktreeRoot: root,
    pathValue: async () => '',
    gitEnv: async () => ({}),
    isOnline: () => true,
    memoryUsedPct: readUsedPct ?? (async () => usedPct),
    launchDeps: {
      baseEnv: {},
      readSecret: async () => null,
      readAccountConfig: async () => ({ file: join(root, '.claude.json'), names: [] }),
      claudePrecomputeAllowed: async () => true,
      hasRemote: async () => true,
      worktreeGitDirs: async () => null,
      repoBaseRef: async () => 'refs/heads/main',
      provision: async () => {}
    }
  }
  let manager = new SessionManager(deps)
  cleanups.push(async () => {
    await manager.shutdown()
    await rm(root, { recursive: true, force: true })
  })
  return {
    get store() {
      return store
    },
    get manager() {
      return manager
    },
    events,
    relaunch: async () => {
      await manager.shutdown()
      store = new StateStore(join(root, 'state.json'))
      manager = new SessionManager({ ...deps, store })
    },
    usedPct: (value: number | null) => {
      usedPct = value
    }
  }
}

it('95 percent queues only new adapters; lower usage rechecks once without repeating notices', async () => {
  vi.useFakeTimers()
  const f = await fixture()
  await f.manager.openSession('a')
  f.usedPct(95)
  await f.manager.sendPrompt('b', 'waiting')
  await f.manager.sendPrompt('a', 'live')
  expect(f.store.get().sessions[0].hasRunTurn).toBe(true)
  expect(f.store.get().sessions[1].status).toBe('queued')
  await vi.advanceTimersByTimeAsync(MEMORY_RECHECK_MS)
  await vi.advanceTimersByTimeAsync(MEMORY_RECHECK_MS)
  expect(
    f.events.flatMap((event) =>
      event.type === 'session-status' && event.sessionId === 'b' ? [event.status] : []
    )
  ).toEqual(['running', 'queued'])
  const items = await f.manager.openSession('b')
  expect(items.filter((item) => item.kind === 'notice')).toHaveLength(1)
  f.usedPct(0)
  await vi.advanceTimersByTimeAsync(MEMORY_RECHECK_MS)
  expect(f.store.get().sessions[1].hasRunTurn).toBe(true)
})

it('rechecks queued memory usage after 30 seconds', async () => {
  vi.useFakeTimers()
  const f = await fixture()
  f.usedPct(99)
  await f.manager.sendPrompt('b', 'waiting')
  expect(f.store.get().sessions[1].status).toBe('queued')
  expect(f.store.get().pendingPrompts[0].text).toBe('waiting')
  f.usedPct(94)
  await vi.advanceTimersByTimeAsync(MEMORY_RECHECK_MS - 1)
  expect(ControlledAgent.instances).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1)
  await vi.waitFor(() => expect(f.store.get().sessions[1].hasRunTurn).toBe(true))
})

it('one recheck pass reads memory once for every queued session', async () => {
  vi.useFakeTimers()
  const read = vi.fn(async () => 95)
  const f = await fixture(read)
  await f.manager.sendPrompt('a', 'first')
  await f.manager.sendPrompt('b', 'second')
  expect(f.store.get().sessions.map((session) => session.status)).toEqual(['queued', 'queued'])
  read.mockClear()
  await vi.advanceTimersByTimeAsync(MEMORY_RECHECK_MS)
  expect(read).toHaveBeenCalledOnce()
  expect(f.store.get().sessions.map((session) => session.status)).toEqual(['queued', 'queued'])
})

it('drains queued sessions in queue order once memory frees', async () => {
  vi.useFakeTimers()
  const f = await fixture()
  f.store.update((draft) => {
    draft.sessions.push(sessionOf('c', { taskId: 'task' }))
  })
  f.usedPct(95)
  for (const id of ['c', 'a', 'b']) await f.manager.sendPrompt(id, 'waiting')
  expect(f.store.get().sessions.map((session) => session.status)).toEqual([
    'queued',
    'queued',
    'queued'
  ])
  const order: string[] = []
  f.manager.beforeTurn((id) => {
    order.push(id)
    return []
  })
  f.usedPct(0)
  await vi.advanceTimersByTimeAsync(MEMORY_RECHECK_MS)
  await vi.waitFor(() => expect(order).toEqual(['c', 'a', 'b']))
})

it('a space never holds a session back: another turn starts while one is running', async () => {
  const { store, manager } = await fixture()
  const hold = ControlledAgent.hold('prompt')
  await manager.sendPrompt('a', 'first')
  await hold.reached.promise
  await manager.sendPrompt('b', 'second')
  expect(store.get().sessions[1].hasRunTurn).toBe(true)
  hold.release.resolve()
})

it('relaunch clears queued status and retries the persisted prompt', async () => {
  const f = await fixture()
  f.usedPct(95)
  await f.manager.sendPrompt('a', 'persisted')
  await f.relaunch()
  f.usedPct(0)
  await f.manager.resumeAfterLaunch()
  expect(f.store.get().sessions[0].hasRunTurn).toBe(true)
})

it('quit clears the memory recheck and never starts queued adapters', async () => {
  vi.useFakeTimers()
  const f = await fixture()
  f.usedPct(99)
  await f.manager.sendPrompt('a', 'persisted')
  await f.manager.shutdown()
  f.usedPct(0)
  await vi.advanceTimersByTimeAsync(MEMORY_RECHECK_MS)
  expect(ControlledAgent.instances).toHaveLength(0)
  expect(vi.getTimerCount()).toBe(0)
})

it('deleting the last waiting prompt releases the session from the start queue', async () => {
  vi.useFakeTimers()
  const f = await fixture()
  f.usedPct(95)
  await f.manager.sendPrompt('b', 'withdraw')
  expect(f.store.get().sessions[1].status).toBe('queued')
  const [pending] = f.store.get().pendingPrompts
  if (!pending) throw new Error('Expected queued prompt')
  await f.manager.deletePrompt('b', pending.id)
  expect(f.store.get().sessions[1].status).toBe('idle')
})

it('cancelling while memory is read does not leave an orphaned queued start', async () => {
  const reached = Promise.withResolvers<void>()
  const usage = Promise.withResolvers<number | null>()
  const { manager, store } = await fixture(async () => {
    reached.resolve()
    return usage.promise
  })
  const sending = manager.sendPrompt('a', 'withdraw')
  await reached.promise
  await manager.cancel('a')
  usage.resolve(95)
  await sending
  expect(store.get().sessions[0].status).toBe('idle')
  expect(store.get().pendingPrompts).toEqual([])
  expect(ControlledAgent.instances).toHaveLength(0)
})

it('a restart is never queued, and its adapter exit rechecks the queue', async () => {
  const f = await fixture()
  await f.manager.openSession('a')
  f.usedPct(95)
  await f.manager.sendPrompt('b', 'waiting')
  expect(f.store.get().sessions[1].status).toBe('queued')
  await f.manager.restartSession('a')
  expect(f.store.get().sessions[0].status).toBe('idle')
  expect(f.store.get().sessions[1].status).toBe('queued')
  expect(ControlledAgent.instances).toHaveLength(2)
  f.usedPct(0)
  await f.manager.restartSession('a')
  await vi.waitFor(() => expect(f.store.get().sessions[1].hasRunTurn).toBe(true))
})

it('refused Codex goal removal reports full memory instead of read-only history', async () => {
  const f = await fixture()
  f.store.update((draft) => {
    draft.sessions[0].agent = 'codex'
  })
  f.usedPct(95)
  await expect(f.manager.controlGoal('a', { type: 'clear' })).rejects.toThrow(
    'Could not remove the goal now: Memory is 95% full.'
  )
  expect(f.store.get().sessions[0].status).toBe('idle')
  expect(f.store.get().pendingPrompts).toEqual([])
  f.usedPct(0)
  await expect(f.manager.controlGoal('a', { type: 'clear' })).resolves.toEqual({})
})

it('opening without work while memory is full stays idle and does not keep awake', async () => {
  vi.useFakeTimers()
  const f = await fixture()
  f.usedPct(95)
  await f.manager.openSession('a')
  await f.manager.openSession('a')
  expect(f.store.get().sessions[0].status).toBe('idle')
  expect(sessionsKeepAwake(f.store.get().sessions)).toBe(false)
  expect(
    f.manager.transcriptSnapshot('a').flatMap((item) => (item.kind === 'notice' ? [item.text] : []))
  ).toEqual(['Agent not started: Memory is 95% full.'])
  f.usedPct(0)
  await vi.advanceTimersByTimeAsync(MEMORY_RECHECK_MS)
  expect(ControlledAgent.instances).toHaveLength(0)
  f.usedPct(95)
  await f.manager.sendPrompt('a', 'actual work')
  expect(sessionsKeepAwake(f.store.get().sessions)).toBe(true)
  expect(f.store.get().sessions[0].status).toBe('queued')
})

it('opening a refused start copies the transcript only for its answer', async () => {
  const f = await fixture()
  f.usedPct(95)
  const snapshot = vi.spyOn(Transcript.prototype, 'snapshot')
  const items = await f.manager.openSession('a')
  expect(snapshot).toHaveBeenCalledOnce()
  expect(items).toMatchObject([{ kind: 'notice', text: 'Agent not started: Memory is 95% full.' }])
  snapshot.mockRestore()
})

it('opening a session with a prompt left by a failed start queues it while memory is full and runs it later', async () => {
  vi.useFakeTimers()
  const f = await fixture()
  f.store.update((draft) => {
    draft.sessions[0].status = 'error'
    draft.pendingPrompts.push({
      id: 'waiting',
      origin: 'user',
      images: [],
      fromSessionId: null,
      startsTurn: true,
      sessionId: 'a',
      text: 'waiting after failed start',
      status: 'queued',
      createdAt: new Date().toISOString()
    })
  })
  f.usedPct(95)
  await f.manager.openSession('a')
  expect(f.store.get().sessions[0].status).toBe('queued')
  expect(sessionsKeepAwake(f.store.get().sessions)).toBe(true)
  expect(
    f.manager.transcriptSnapshot('a').flatMap((item) => (item.kind === 'notice' ? [item.text] : []))
  ).toEqual(['Queued: Memory is 95% full.'])
  expect(ControlledAgent.instances).toHaveLength(0)
  f.usedPct(0)
  await vi.advanceTimersByTimeAsync(MEMORY_RECHECK_MS)
  expect(f.store.get().sessions[0].hasRunTurn).toBe(true)
})

it('opening a refused start then queueing prompts shows only one refusal notice', async () => {
  const f = await fixture()
  f.usedPct(95)
  await f.manager.openSession('a')
  f.usedPct(97)
  await f.manager.sendPrompt('a', 'first')
  await f.manager.sendPrompt('a', 'second')
  const notices = f.manager
    .transcriptSnapshot('a')
    .flatMap((item) => (item.kind === 'notice' ? [item.text] : []))
  expect(notices).toEqual(['Agent not started: Memory is 95% full.'])
  expect(f.store.get().sessions[0].status).toBe('queued')
})

it('a refusal after the session has run shows its own queued notice', async () => {
  vi.useFakeTimers()
  const f = await fixture()
  f.store.update((draft) => {
    draft.settings.idleReaperMinutes = 1
  })
  f.usedPct(95)
  await f.manager.openSession('a')
  f.usedPct(0)
  await f.manager.sendPrompt('a', 'first')
  await vi.waitFor(() => {
    expect(f.store.get().sessions[0].hasRunTurn).toBe(true)
    expect(f.store.get().sessions[0].status).toBe('idle')
  })
  await vi.advanceTimersByTimeAsync(60_000)
  f.usedPct(95)
  await f.manager.sendPrompt('a', 'second')
  expect(f.store.get().sessions[0].status).toBe('queued')
  const notices = f.manager
    .transcriptSnapshot('a')
    .flatMap((item) => (item.kind === 'notice' ? [item.text] : []))
  expect(notices.at(-1)).toBe('Queued: Memory is 95% full.')
})

it('Stop withdraws an admission-refused lead and keeps bundled messages queued', async () => {
  vi.useFakeTimers()
  const f = await fixture()
  f.usedPct(99)
  await f.manager.enqueue('a', { origin: 'message', text: 'context', startsTurn: false })
  await f.manager.sendPrompt('a', 'withdraw')
  await f.manager.cancel('a')
  expect(f.store.get().sessions[0].status).toBe('idle')
  expect(f.store.get().pendingPrompts.map((p) => p.text)).toEqual(['context'])
  f.usedPct(0)
  await vi.advanceTimersByTimeAsync(MEMORY_RECHECK_MS)
  expect(ControlledAgent.instances).toHaveLength(0)
  await f.manager.sendPrompt('a', 'replacement')
  expect(JSON.stringify(f.manager.transcriptSnapshot('a'))).not.toContain('withdraw')
})

it('Stop withdraws the composed lead and dispatches the remaining wake and prompt', async () => {
  vi.useFakeTimers()
  const f = await fixture()
  f.usedPct(99)
  await f.manager.enqueue('a', {
    origin: 'message',
    text: 'wake',
    fromSessionId: 'b',
    startsTurn: true
  })
  await f.manager.sendPrompt('a', 'first')
  await f.manager.sendPrompt('a', 'second')
  await f.manager.cancel('a')
  expect(
    f.store
      .get()
      .pendingPrompts.filter((p) => p.sessionId === 'a' && p.status === 'queued')
      .map((p) => p.text)
  ).toEqual(['wake', 'second'])
  expect(f.store.get().sessions[0].status).toBe('queued')
  f.usedPct(0)
  await vi.advanceTimersByTimeAsync(MEMORY_RECHECK_MS)
  await vi.waitFor(() => expect(ControlledAgent.sent).toHaveLength(1))
  expect(ControlledAgent.sent[0].text).toContain('wake')
  expect(ControlledAgent.sent[0].text).toContain('second')
  expect(ControlledAgent.sent[0].text).not.toContain('first')
})

it('Stop settles compaction waiting for admission', async () => {
  vi.useFakeTimers()
  const f = await fixture()
  f.usedPct(99)
  const compacted = f.manager.compact('a')
  await vi.waitFor(() => expect(f.store.get().sessions[0].status).toBe('queued'))
  await f.manager.cancel('a')
  expect(await compacted).toEqual({ mode: 'cancelled' })
})

it('discards a stopped prompt admission result and checks its replacement immediately', async () => {
  vi.useFakeTimers()
  const firstCheck = Promise.withResolvers<number>()
  const checking = Promise.withResolvers<void>()
  const readUsedPct = vi
    .fn(async () => 0)
    .mockImplementationOnce(() => {
      checking.resolve()
      return firstCheck.promise
    })
  const { manager } = await fixture(readUsedPct)
  const first = manager.sendPrompt('a', 'withdraw')
  await checking.promise
  await manager.cancel('a')
  const replacement = manager.sendPrompt('a', 'replacement')
  firstCheck.resolve(95)
  await Promise.all([first, replacement])
  expect(readUsedPct).toHaveBeenCalledTimes(2)
  expect(ControlledAgent.sent.map(({ text }) => text)).toEqual([
    expect.stringContaining('replacement')
  ])
  expect(ControlledAgent.sent[0].text).not.toContain('withdraw')
  expect(manager.transcriptSnapshot('a')).not.toContainEqual(
    expect.objectContaining({ kind: 'notice', text: 'Queued: Memory is 95% full.' })
  )
})

it('clears the refusal notice when the last queued prompt is deleted', async () => {
  const f = await fixture()
  f.usedPct(95)
  await f.manager.sendPrompt('a', 'withdraw')
  f.manager.notice('a', 'Unrelated notice')
  await f.manager.deletePrompt('a', f.store.get().pendingPrompts[0].id)
  expect(f.manager.transcriptSnapshot('a').filter((item) => item.kind === 'notice')).toMatchObject([
    { text: 'Unrelated notice' }
  ])
})

it('keeps a gated prompt across quit and relaunch, sends it once when admitted and clears its Queued notice', async () => {
  vi.useFakeTimers()
  const f = await fixture()
  f.usedPct(95)
  await f.manager.sendPrompt('a', 'persisted')
  await f.relaunch()
  await f.manager.resumeAfterLaunch()
  expect(f.store.get().pendingPrompts).toMatchObject([{ text: 'persisted', status: 'queued' }])
  expect(ControlledAgent.instances).toHaveLength(0)
  const prompt = vi.spyOn(ControlledAgent.prototype, 'prompt')
  f.usedPct(0)
  await vi.advanceTimersByTimeAsync(MEMORY_RECHECK_MS)
  await vi.waitFor(() => expect(f.store.get().pendingPrompts).toEqual([]))
  expect(prompt).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('persisted'), [])
  expect(f.manager.transcriptSnapshot('a').filter((item) => item.kind === 'notice')).toEqual([])
  prompt.mockRestore()
})

it('keeps available bytes and total bytes for the toolbar and rejects invalid samples', async () => {
  const sample = await readFile('tests/fixtures/vm-stat.txt', 'utf8')
  expect(memorySnapshot('17179869184\n', sample)).toEqual({
    total: 17179869184,
    available: (12087 + 410048 + 10931 + 5025) * 16384
  })
  expect(memorySnapshot('bad', sample)).toBeNull()
  expect(memorySnapshot('0', sample)).toBeNull()
  expect(memorySnapshot('17179869184', 'bad')).toBeNull()
  expect(memorySnapshot('1', sample)).toBeNull()
})

it('a snapshot needs a positive total and an available figure within it', () => {
  const snapshot = snapshotOf(16e9, 4e9)
  expect(snapshot).toEqual({ total: 16e9, available: 4e9 })
  expect(snapshot && usedPctOf(snapshot)).toBe(75)
  expect(snapshotOf(0, 0)).toBeNull()
  expect(snapshotOf(8e9, 9e9)).toBeNull()
  expect(snapshotOf(8e9, -1)).toBeNull()
  expect(snapshotOf(NaN, 1)).toBeNull()
})

it.each([
  [94, false],
  [95, true]
] as const)('classifies %s percent used', (pct, full) => {
  const used = usedPctOf({ total: 100, available: 100 - pct })
  expect(used).toBe(pct)
  expect(memoryFull(used)).toBe(full)
})
