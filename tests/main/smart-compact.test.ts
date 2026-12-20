import * as handoverFiles from '../../src/main/agents/handover'
import { RequestError } from '@agentclientprotocol/sdk'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { t } from '../../src/renderer/src/strings/t'
import { SessionManager } from '../../src/main/agents/session-manager'
import { SavedChats } from '../../src/main/agents/saved-chats'
import { PromptImageStash } from '../../src/main/agents/prompt-images'
import { StateStore } from '../../src/main/store'
import { boardModel, contextOf } from '../../src/renderer/src/board-model'
import { ControlledAgent } from '../fixtures/controlled-agent'
import { sessionOf, taskOf } from '../fixtures/session'
import type { MolyEvent } from '../../src/shared/types'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
vi.mock('../../src/main/agents/acp-session', async () => ({
  AcpSession: (await import('../fixtures/controlled-agent')).ControlledAgent
}))
let root: string
let store: StateStore
let manager: SessionManager
let events: MolyEvent[]
const managers: SessionManager[] = []
function makeManager(): SessionManager {
  const result = new SessionManager({
    nodeRunner: process.execPath,
    agentLogs: { target: async () => null, remove: async () => {} },
    images: new PromptImageStash(join(root, 'prompt-images')),
    isOnline: () => true,
    memoryUsedPct: async () => 0,
    store,
    worktreeRoot: root,
    handoffsDir: join(root, 'handoffs'),
    notifier: { notify: () => {} },
    pathValue: async () => '',
    emit: (event) => {
      events.push(event)
    },
    gitEnv: async () => ({}),
    launchDeps: {
      baseEnv: {},
      provision: async () => {},
      hasRemote: async () => true,
      worktreeGitDirs: async () => null,
      repoBaseRef: async () => 'refs/heads/main'
    }
  })
  managers.push(result)
  return result
}
async function reply(text: string): Promise<void> {
  const done = Promise.withResolvers<void>()
  const off = manager.onTurnEnd((e) => {
    if (e.sessionId === 's') done.resolve()
  })
  await manager.sendPrompt('s', text)
  await done.promise
  off()
  await manager.transition('s', async () => {})
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'smart-compact-'))
  vi.stubEnv('MOLY_CLAUDE_BASE', join(root, 'base'))
  events = []
  ControlledAgent.reset()
  await mkdir(join(root, 'account'))
  store = new StateStore(join(root, 'state.json'))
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
    d.tasks.push(taskOf('task', { worktreePath: root }))
    d.sessions.push(
      sessionOf('s', {
        taskId: 'task',
        accountId: 'A',
        options: { model: 'small', effort: 'high' }
      })
    )
    d.spaces[0].identity.claudeAccountIds = ['A']
    d.aiAccounts.push({
      id: 'A',
      label: 'A',
      vendor: 'claude',
      configDir: join(root, 'account'),
      email: null,
      createdAt: ''
    })
  })
  manager = makeManager()
})
afterEach(async () => {
  for (const item of managers.splice(0)) await item.shutdown()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})
it('saves the handover and continues on the same task and account, disposing the old process', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-14T12:00:00.000Z'))
  await reply('Fix the parser')
  const preview = {
    url: 'https://example.com/settings',
    device: 'phone' as const,
    placement: 'window' as const,
    open: true
  }
  store.update((draft) => {
    draft.sessions[0].preview = preview
  })
  const dispose = vi.spyOn(ControlledAgent.instances[0], 'dispose')
  const result = await manager.compact('s', { mode: 'fresh' })
  expect(result).toMatchObject({ mode: 'handover', file: join(root, 'handoffs', 's-1.md') })
  if (result.mode !== 'handover' || !result.file) throw new Error('Expected handover')
  expect((await readFile(result.file, 'utf8')).length).toBeGreaterThanOrEqual(200)
  expect(store.get().sessions[0]).toMatchObject({
    supersededBy: result.sessionId,
    deleteAfter: '2026-12-14T12:00:00.000Z',
    status: 'stopped'
  })
  expect(manager.getPendingAttention().liveActivities?.s?.turnStartedAt).toBeUndefined()
  expect(dispose).toHaveBeenCalledOnce()
  await manager.transition('s', async () => {})
  expect(manager.transcriptSnapshot('s')).toEqual([])
  const successor = store.get().sessions.find((s) => s.id === result.sessionId)
  expect(successor?.preview).toEqual(preview)
  expect(store.get().sessions[0].preview).toBeNull()
  expect(successor).toMatchObject({
    taskId: 'task',
    accountId: 'A',
    policy: 'ask',
    options: { model: 'small', effort: 'high' }
  })
  const chat = await manager.openSession(result.sessionId)
  const prompt = `${t('prompts.continueFromHandover', { file: result.file })} ${t('prompts.continueAfterCompact')}`
  expect(JSON.stringify(chat)).toContain(prompt)
  expect(prompt).toMatch(/ask the operator whether to proceed, and wait for their answer/)
  expect(prompt).not.toMatch(/account|usage|limit|switch|another agent/i)
  const board = boardModel(store.get(), {
    requests: [],
    quickReplies: {},
    lastLine: {},
    background: {},
    orchestrators: {}
  })
  const cards = board.lanes.flatMap((lane) => lane.cards)
  expect(cards).toHaveLength(1)
  expect(cards[0].sessionId).toBe(result.sessionId)
  const continued = store.get().sessions.find(({ id }) => id === result.sessionId)
  expect(continued && (contextOf(continued) ?? 0)).toBeLessThan(0.01)
  expect(JSON.stringify(await manager.openSession('s'))).toContain('Fix the parser')
  expect(JSON.stringify(manager.transcriptSnapshot('s'))).toContain('Fix the parser')
  const instances = ControlledAgent.instances.length
  expect(JSON.stringify(await manager.openSession('s'))).toContain('Fix the parser')
  expect(ControlledAgent.instances).toHaveLength(instances)
  expect(dispose).toHaveBeenCalledOnce()
  await expect(manager.sendPrompt('s', 'again')).rejects.toThrow('read-only')
})
it.each(['smart', 'fresh'] as const)(
  '%s compact saves the whole handover turn before a short status message',
  async (mode) => {
    await reply('Earlier context')
    const agent = ControlledAgent.instances[0]
    const sessionId = store.get().sessions[0].acpSessionId
    if (!sessionId) throw new Error('Expected an ACP session')
    const handover = 'Preserve the parser decisions and remaining implementation work. '.repeat(5)
    const status = 'Status: handover complete.'
    vi.spyOn(agent, 'prompt').mockImplementationOnce(async () => {
      agent.say(handover)
      agent.emit('update', {
        sessionId,
        update: {
          sessionUpdate: 'agent_thought_chunk',
          content: { type: 'text', text: 'Prepare the status report' }
        }
      })
      agent.say(status)
      return { stopReason: 'end_turn' }
    })

    const result = await manager.compact('s', { mode })

    expect(result.mode).toBe('handover')
    if (result.mode !== 'handover' || !result.file) throw new Error('Expected handover')
    expect(await readFile(result.file, 'utf8')).toBe(`${handover}\n\n${status}`)
    if (mode === 'smart') {
      await manager.transition('s', async () => {})
      expect(ControlledAgent.sent.at(-1)?.text).toContain(`${handover}\n\n${status}`)
    }
  }
)
it('a short reply falls back to native compact with a persisted outcome', async () => {
  await writeFile(join(root, 'fake-short-reply'), '')
  expect(await manager.compact('s')).toEqual({ mode: 'native' })
  expect(store.get().sessions).toHaveLength(1)
  const chat = JSON.stringify(await manager.openSession('s'))
  expect(chat).toContain('/compact')
  expect(store.get().sessions[0].promptOrigins[0].compactOutcome).toEqual({ status: 'native' })
})
it('native compact does not request a handover', async () => {
  expect(await manager.compact('s', { mode: 'native' })).toEqual({ mode: 'native' })
  expect(store.get().sessions).toHaveLength(1)
})
it('compact waits behind a running turn and moves later prompts to its successor', async () => {
  await manager.sendPrompt('s', 'HOLD')
  const compacted = manager.compact('s', { mode: 'fresh' })
  await manager.sendPrompt('s', 'queued work')
  ControlledAgent.instances[0].release()
  const result = await compacted
  if (result.mode !== 'handover' || !result.file) throw new Error('Expected handover')
  await manager.transition(result.sessionId, async () => {})
  await manager.openSession(result.sessionId)
  await vi.waitFor(() =>
    expect(JSON.stringify(manager.transcriptSnapshot(result.sessionId))).toContain('queued work')
  )
  expect(JSON.stringify(await manager.openSession('s'))).not.toContain('queued work')
})
it('history load failure after relaunch uses the durable transcript and moves the inbox', async () => {
  await reply('Remember the parser decision')
  await manager.enqueue('s', { origin: 'message', text: 'queued note', startsTurn: false })
  await manager.shutdown()
  store = new StateStore(join(root, 'state.json'))
  manager = makeManager()
  vi.spyOn(ControlledAgent.prototype, 'loadSession').mockRejectedValue(
    RequestError.sessionNotFound('missing')
  )
  await manager.restartSession('s')
  const old = store.get().sessions[0]
  expect(old.supersededBy).toBeTruthy()
  const next = store.get().sessions.find((s) => s.id === old.supersededBy)
  expect(next).toMatchObject({ accountId: 'A', options: old.options })
  expect(await readFile(join(root, 'handoffs', 's-1.md'), 'utf8')).toContain(
    'Remember the parser decision'
  )
  if (!next) throw new Error('Missing successor')
  const chat = JSON.stringify(await manager.openSession(next.id))
  expect(chat).toContain('queued note')
  expect(chat).toContain('Continue work in this worktree. Read')
})
it.each(['Authentication required', 'Network connection failed'])(
  'does not recover %s as lost history',
  async (message) => {
    await reply('earlier')
    vi.spyOn(ControlledAgent.prototype, 'loadSession').mockRejectedValue(new Error(message))
    await expect(manager.restartSession('s')).rejects.toThrow(message)
    expect(store.get().sessions).toHaveLength(1)
  }
)

it('a failed handover turn falls back to native compact', async () => {
  await reply('earlier')
  vi.spyOn(ControlledAgent.instances[0], 'prompt').mockRejectedValueOnce(new Error('Failed reply'))
  expect(await manager.compact('s')).toEqual({ mode: 'native' })
  expect(
    store.get().sessions[0].promptOrigins.find((entry) => entry.process === 'handover')
      ?.compactOutcome
  ).toEqual({ status: 'native' })
})
it('handover files can be read and edited, but outside paths and symlinks are rejected', async () => {
  const result = await manager.compact('s')
  if (result.mode !== 'handover' || !result.file) throw new Error('Expected handover')
  await manager.writeHandover(result.file, 'Updated handover')
  expect(await manager.readHandover(result.file)).toBe('Updated handover')
  const outside = join(root, 'outside.md')
  await writeFile(outside, 'private')
  const linked = join(root, 'handoffs', 'linked.md')
  await symlink(outside, linked)
  for (const file of [outside, linked, join(root, 'handoffs', '..', 'outside.md')]) {
    await expect(manager.readHandover(file)).rejects.toThrow('Not a handover file')
    await expect(manager.writeHandover(file, 'overwritten')).rejects.toThrow('Not a handover file')
  }
  expect(await readFile(outside, 'utf8')).toBe('private')
})
it('quit releases a compact waiting for a running turn', async () => {
  await manager.sendPrompt('s', 'HOLD')
  const compacted = expect(manager.compact('s')).rejects.toThrow()
  manager.prepareQuit()
  await compacted
})
it('recovery during queued dispatch continues once and does not send work through the old session', async () => {
  await reply('earlier')
  await manager.shutdown()
  await new SavedChats(store.transcriptDirectory).remove('s')
  manager = makeManager()
  vi.spyOn(ControlledAgent.prototype, 'loadSession').mockRejectedValue(
    RequestError.sessionNotFound('missing')
  )
  const completed = Promise.withResolvers<void>()
  const off = manager.onTurnEnd((event) => {
    if (event.sessionId !== 's' && event.origins.includes('user')) completed.resolve()
  })
  await manager.sendPrompt('s', 'new work')
  await completed.promise
  off()
  const nextId = store.get().sessions[0].supersededBy
  expect(nextId).toBeTruthy()
  if (!nextId) throw new Error('Missing successor')
  await manager.transition(nextId, async () => {})
  const chat = JSON.stringify(await manager.openSession(nextId))
  expect(chat).toContain('new work')
  expect(store.get().pendingPrompts).toEqual([])
})
it('load recovery prefers the previous handover when no transcript digest exists', async () => {
  const file = join(root, 'handoffs', 'previous.md')
  await mkdir(join(root, 'handoffs'), { recursive: true })
  await writeFile(file, 'Saved next steps')
  store.update((d) => {
    d.sessions[0].acpSessionId = 'missing'
    d.sessions[0].handoverFile = file
  })
  vi.spyOn(ControlledAgent.prototype, 'loadSession').mockRejectedValue(
    RequestError.sessionNotFound('missing')
  )
  await manager.restartSession('s')
  expect(await readFile(join(root, 'handoffs', 's-1.md'), 'utf8')).toBe('Saved next steps')
})

it('compact releases a paused session and does not remain queued forever', async () => {
  store.update((d) => {
    d.sessions[0].pausedUntil = '2099-01-01T00:00:00Z'
  })
  expect(await manager.compact('s', { mode: 'native' })).toEqual({ mode: 'native' })
  expect(store.get().sessions[0].pausedUntil).toBeNull()
})
it('compact resolves when loading its source requires recovery', async () => {
  await reply('Remember these decisions')
  await manager.shutdown()
  await new SavedChats(store.transcriptDirectory).remove('s')
  manager = makeManager()
  vi.spyOn(ControlledAgent.prototype, 'loadSession').mockRejectedValue(
    RequestError.sessionNotFound('missing')
  )
  const result = await manager.compact('s')
  expect(result.mode).toBe('handover')
  expect(store.get().sessions).toHaveLength(2)
})
it('read-only history cannot be restarted', async () => {
  await manager.compact('s', { mode: 'fresh' })
  await expect(manager.restartSession('s')).rejects.toThrow('read-only')
})

it('history recovery during account switch uses the target account', async () => {
  await reply('earlier decision')
  await mkdir(join(root, 'B'))
  store.update((d) => {
    d.spaces[0].identity.claudeAccountIds.push('B')
    d.aiAccounts.push({
      id: 'B',
      label: 'B',
      vendor: 'claude',
      configDir: join(root, 'B'),
      email: null,
      createdAt: ''
    })
  })
  vi.spyOn(ControlledAgent.prototype, 'loadSession').mockRejectedValue(
    RequestError.sessionNotFound('missing')
  )
  const result = await manager.switchAccount('s', 'B')
  expect(result.mode).toBe('load')
  expect(result.sessionId).toBe(store.get().sessions[0].supersededBy)
  expect(store.get().sessions.find((s) => s.id === result.sessionId)?.accountId).toBe('B')
})
it('recovery digests are bounded and survive a failed authentication reload', async () => {
  await reply('x'.repeat(10000))
  const digest = await readFile(join(root, 'handoffs', 's.digest'), 'utf8')
  expect(digest?.length).toBeLessThanOrEqual(8000)
  await manager.shutdown()
  await new SavedChats(store.transcriptDirectory).remove('s')
  manager = makeManager()
  vi.spyOn(ControlledAgent.prototype, 'loadSession').mockRejectedValue(
    new Error('Authentication required')
  )
  await manager.sendPrompt('s', 'later')
  expect(await readFile(join(root, 'handoffs', 's.digest'), 'utf8')).toBe(digest)
})

it('Stop cancels a fresh-session handover without native fallback or notice', async () => {
  const gate = ControlledAgent.hold('prompt')
  const compacted = manager.compact('s', { mode: 'fresh' })
  await gate.reached.promise
  await manager.cancel('s')
  gate.release.resolve()
  expect(await compacted).toEqual({ mode: 'cancelled' })
  const chat = JSON.stringify(await manager.openSession('s'))
  expect(chat).not.toContain('/compact')
  expect(chat).not.toContain("Couldn't write a handover")
})

it('recovers without a summary using a continuation prompt and no handover file', async () => {
  store.update((draft) => {
    draft.sessions[0].acpSessionId = 'missing'
  })
  vi.spyOn(ControlledAgent.prototype, 'loadSession').mockRejectedValue(
    RequestError.sessionNotFound('missing')
  )
  const result = await manager.compact('s')
  expect(result).toMatchObject({ mode: 'handover', file: null })
  if (result.mode !== 'handover') throw new Error('Expected recovery')
  expect(store.get().sessions).toHaveLength(2)
  expect(ControlledAgent.instances).toHaveLength(2)
  const chat = await manager.openSession(result.sessionId)
  expect(chat).toContainEqual(
    expect.objectContaining({ kind: 'user', origin: 'continue', process: 'continuation' })
  )
  expect(JSON.stringify(chat)).toContain('Continued in a fresh session.')
  expect(JSON.stringify(chat)).toContain(t('prompts.continueAfterCompact'))
  expect(JSON.stringify(chat)).not.toContain(t('prompts.continue'))
  await expect(readFile(join(root, 'handoffs', 's-1.md'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('replays previous history without MCP servers or restoring mode and options', async () => {
  await reply('Remember this')
  await manager.compact('s', { mode: 'fresh' })
  await manager.shutdown()
  await new SavedChats(store.transcriptDirectory).remove('s')
  manager = makeManager()
  const load = vi.spyOn(ControlledAgent.prototype, 'loadSession')
  const option = vi.spyOn(ControlledAgent.prototype, 'setConfigOption')
  const dispose = vi.spyOn(ControlledAgent.prototype, 'dispose')
  const chat = await manager.openSession('s')
  expect(JSON.stringify(chat)).toContain('Remember this')
  expect(load.mock.calls[0]?.[2]).toEqual([])
  expect(option).not.toHaveBeenCalled()
  expect(dispose).toHaveBeenCalledOnce()
})

it('reports unavailable previous history once and stops the adapter', async () => {
  await reply('Remember this')
  await manager.compact('s', { mode: 'fresh' })
  await manager.shutdown()
  await new SavedChats(store.transcriptDirectory).remove('s')
  manager = makeManager()
  vi.spyOn(ControlledAgent.prototype, 'loadSession').mockRejectedValue(
    RequestError.sessionNotFound('missing')
  )
  const dispose = vi.spyOn(ControlledAgent.prototype, 'dispose')
  const chat = await manager.openSession('s')
  expect(chat.filter((item) => item.kind === 'notice')).toEqual([
    expect.objectContaining({ text: "Couldn't load this session's history: Resource not found" })
  ])
  expect(dispose).toHaveBeenCalledOnce()
  expect(store.get().sessions).toHaveLength(2)
})

it('reports missing handover files and missing handoff folders clearly', async () => {
  const file = join(root, 'handoffs', 'missing.md')
  await expect(manager.readHandover(file)).rejects.toThrow('Handover file not found')
  await mkdir(join(root, 'handoffs'))
  await expect(manager.readHandover(file)).rejects.toThrow('Handover file not found')
})

it('fails compact when the successor cannot start and keeps the source usable', async () => {
  await reply('earlier work')
  vi.spyOn(ControlledAgent.prototype, 'newSession').mockImplementationOnce(function (
    this: ControlledAgent
  ) {
    const error = new Error('Successor exited')
    this.emit('exit', 3, error)
    return Promise.reject(error)
  })
  await expect(manager.compact('s', { mode: 'fresh' })).rejects.toThrow('Successor exited')
  expect(store.get().sessions).toHaveLength(1)
  expect(store.get().sessions[0].supersededBy).toBeNull()
  expect(store.get().pendingPrompts).toEqual([])
  await reply('still usable')
})

it.each([false, true])(
  'transfers missing history once with its durable summary (paused: %s)',
  async (paused) => {
    await reply('Remember the parser decision')
    await manager.shutdown()
    manager = makeManager()
    vi.spyOn(ControlledAgent.prototype, 'loadSession').mockRejectedValue(
      RequestError.sessionNotFound('missing')
    )
    if (paused)
      store.update((d) => {
        d.sessions[0].pausedUntil = '2099-01-01T00:00:00Z'
      })
    const next = await manager.transferToVendor('s', 'codex')
    expect(store.get().sessions).toHaveLength(2)
    expect(next.agent).toBe('codex')
    expect(JSON.stringify(await manager.openSession(next.id))).toContain(
      'Remember the parser decision'
    )
  }
)

it('transfers missing history with user work queued ahead of the handoff', async () => {
  await reply('Remember the parser decision')
  await manager.shutdown()
  await new SavedChats(store.transcriptDirectory).remove('s')
  manager = makeManager()
  vi.spyOn(ControlledAgent.prototype, 'loadSession').mockRejectedValue(
    RequestError.sessionNotFound('missing')
  )
  store.update((d) => {
    d.pendingPrompts.push({
      id: 'user',
      sessionId: 's',
      text: 'Continue the parser work',
      origin: 'user',
      status: 'queued',
      startsTurn: true,
      images: [],
      fromSessionId: null,
      createdAt: ''
    })
  })
  const next = await manager.transferToVendor('s', 'codex')
  expect(next.agent).toBe('codex')
  expect(JSON.stringify(await manager.openSession(next.id))).toContain(
    'Remember the parser decision'
  )
})

it('drops orphaned compact entries on relaunch while retaining user work', async () => {
  const prompt = vi.spyOn(ControlledAgent.prototype, 'prompt')
  store.update((d) => {
    for (const origin of ['compact', 'user'] as const)
      d.pendingPrompts.push({
        id: origin,
        sessionId: 's',
        text: origin === 'user' ? 'HOLD' : 'compact',
        origin,
        status: 'queued',
        startsTurn: true,
        images: [],
        fromSessionId: null,
        createdAt: ''
      })
  })
  await manager.resumeAfterLaunch()
  expect(store.get().pendingPrompts.map((p) => p.origin)).toEqual(['user'])
  expect(prompt).toHaveBeenCalledWith(expect.stringMatching(/(^|\n)HOLD$/), [])
  expect(prompt).not.toHaveBeenCalledWith(expect.stringMatching(/(^|\n)compact$/), [])
  ControlledAgent.instances[0].release()
})

it('deletes a queued compact and settles its caller without running it', async () => {
  await manager.sendPrompt('s', 'HOLD')
  const compacted = manager.compact('s')
  await manager.transition('s', async () => {})
  const queued = store.get().pendingPrompts.find((p) => p.origin === 'compact')
  if (!queued) throw new Error('Missing queued compact')
  await manager.deletePrompt('s', queued.id)
  expect(await compacted).toEqual({ mode: 'cancelled' })
  expect(store.get().pendingPrompts.some((p) => p.origin === 'compact')).toBe(false)
  ControlledAgent.instances[0].release()
})

it('failed native compact leaves no queued command after a start failure', async () => {
  vi.spyOn(ControlledAgent.prototype, 'newSession').mockRejectedValue(new Error('Start failed'))
  await expect(manager.compact('s', { mode: 'native' })).rejects.toThrow('Start failed')
  expect(store.get().pendingPrompts).toEqual([])
})

it('preserves app prompt labels through persisted replay', async () => {
  const result = await manager.compact('s', { mode: 'fresh' })
  if (result.mode !== 'handover') throw new Error('Expected handover')
  await manager.transition(result.sessionId, async () => {})
  await manager.shutdown()
  store = new StateStore(join(root, 'state.json'))
  manager = makeManager()
  expect(await manager.openSession('s')).toContainEqual(
    expect.objectContaining({
      kind: 'user',
      origin: 'compact',
      process: 'handover',
      compactOutcome: { status: 'written', sessionId: result.sessionId }
    })
  )
  expect(await manager.openSession(result.sessionId)).toContainEqual(
    expect.objectContaining({ kind: 'user', origin: 'continue', process: 'continuation' })
  )
})

it('forgetting removes only exclusively owned handover files and digests', async () => {
  const dir = join(root, 'handoffs')
  await mkdir(dir)
  for (const name of ['s-1.md', 's-2.md', 's.digest', 's-other-1.md'])
    await writeFile(join(dir, name), 'private history')
  store.update((d) => {
    d.tasks[0].adopted = true
  })
  await manager.removeTask('task')
  for (const name of ['s-1.md', 's-2.md', 's.digest'])
    await expect(readFile(join(dir, name))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(join(dir, 's-other-1.md'), 'utf8')).toBe('private history')
})

it('refuses a second compact with a different native option', async () => {
  await manager.sendPrompt('s', 'HOLD')
  const first = manager.compact('s')
  const second = expect(manager.compact('s', { mode: 'native' })).rejects.toThrow(
    'already compacting'
  )
  ControlledAgent.instances[0].release()
  await first
  await second
})

it('refuses same-vendor transfer without clearing the pause or changing state', async () => {
  store.update((d) => {
    d.sessions[0].pausedUntil = '2099-01-01T00:00:00Z'
  })
  const before = store.get()
  await expect(manager.transferToVendor('s', 'claude')).rejects.toThrow('Already on Claude')
  expect(store.get()).toEqual(before)
})

it('marks native fallback while running, then persists cancellation through replay', async () => {
  await writeFile(join(root, 'fake-short-reply'), '')
  const first = ControlledAgent.hold('prompt')
  const compacted = manager.compact('s')
  await first.reached.promise
  const fallback = ControlledAgent.hold('prompt')
  first.release.resolve()
  await fallback.reached.promise
  expect(manager.transcriptSnapshot('s')).toContainEqual(
    expect.objectContaining({
      kind: 'user',
      process: 'handover',
      compactOutcome: expect.objectContaining({ status: 'fallback' })
    })
  )
  await manager.cancel('s')
  fallback.release.resolve()
  expect(await compacted).toEqual({ mode: 'cancelled' })
  await manager.shutdown()
  store = new StateStore(join(root, 'state.json'))
  manager = makeManager()
  const replay = await manager.openSession('s')
  expect(replay).toContainEqual(
    expect.objectContaining({
      kind: 'user',
      process: 'handover',
      compactOutcome: expect.objectContaining({ status: 'stopped' })
    })
  )
})

it('keeps an earlier stopped compact stopped after a successful handover', async () => {
  const gate = ControlledAgent.hold('prompt')
  const stopped = manager.compact('s', { mode: 'fresh' })
  await gate.reached.promise
  await manager.cancel('s')
  gate.release.resolve()
  expect(await stopped).toEqual({ mode: 'cancelled' })
  const result = await manager.compact('s', { mode: 'fresh' })
  expect(result.mode).toBe('handover')
  const outcomes = store
    .get()
    .sessions[0].promptOrigins.filter((entry) => entry.process === 'handover')
    .map((entry) => entry.compactOutcome?.status)
  expect(outcomes).toEqual(['stopped', 'written'])
  expect(events).toContainEqual(
    expect.objectContaining({
      type: 'chat',
      item: expect.objectContaining({
        kind: 'user',
        process: 'handover',
        compactOutcome: expect.objectContaining({ status: 'written' })
      })
    })
  )
})

it('records a written handover when a running compact recovers lost history', async () => {
  const gate = ControlledAgent.hold('prompt')
  const compacted = manager.compact('s')
  await gate.reached.promise
  vi.spyOn(ControlledAgent.prototype, 'loadSession').mockRejectedValue(
    RequestError.sessionNotFound('missing')
  )
  ControlledAgent.instances[0].emit('exit', 1, new Error('Agent exited'))
  const result = await compacted
  if (result.mode !== 'handover') throw new Error('Expected recovery')
  expect(store.get().sessions[0].promptOrigins[0].compactOutcome).toEqual({
    status: 'written',
    sessionId: result.sessionId
  })
  expect(await manager.openSession('s')).toContainEqual(
    expect.objectContaining({
      kind: 'user',
      process: 'handover',
      compactOutcome: { status: 'written', sessionId: result.sessionId }
    })
  )
})

it('stops an unfinished native fallback on replay after quitting', async () => {
  await writeFile(join(root, 'fake-short-reply'), '')
  const first = ControlledAgent.hold('prompt')
  const compacted = manager.compact('s')
  const rejected = expect(compacted).rejects.toThrow()
  await first.reached.promise
  const fallback = ControlledAgent.hold('prompt')
  first.release.resolve()
  await fallback.reached.promise
  manager.prepareQuit()
  await rejected
  await manager.shutdown()
  store = new StateStore(join(root, 'state.json'))
  manager = makeManager()
  expect(await manager.openSession('s')).toContainEqual(
    expect.objectContaining({
      kind: 'user',
      process: 'handover',
      compactOutcome: { status: 'stopped' }
    })
  )
})

it('smart compact saves and sends the handover after native compact in one session', async () => {
  await reply('Original work')
  const acpId = store.get().sessions[0].acpSessionId
  const result = await manager.compact('s')
  if (result.mode !== 'handover' || !result.file) throw new Error('Expected handover')
  await manager.transition('s', async () => {})
  const handover = await readFile(result.file, 'utf8')
  expect(result.sessionId).toBe('s')
  expect(store.get().sessions).toHaveLength(1)
  expect(store.get().sessions[0]).toMatchObject({ acpSessionId: acpId, supersededBy: null })
  expect(ControlledAgent.instances).toHaveLength(1)
  const prompts = ControlledAgent.sent.map(({ text }) => text)
  expect(prompts.at(-2)).toBe('/compact')
  expect(prompts.at(-1)).toBe(`${handover}\n\n${t('prompts.continueAfterCompact')}`)
  const chat = JSON.stringify(await manager.openSession('s'))
  expect(chat).toContain('Original work')
  expect(chat).toContain('/compact')
  expect(chat).toContain('continuation')
})

it('Stop during the smart handover stops without native compact', async () => {
  const gate = ControlledAgent.hold('prompt')
  const compacted = manager.compact('s')
  await gate.reached.promise
  await manager.cancel('s')
  gate.release.resolve()
  expect(await compacted).toEqual({ mode: 'cancelled' })
  expect(ControlledAgent.sent.map(({ text }) => text)).not.toContain('/compact')
  expect(store.get().sessions[0].promptOrigins[0].compactOutcome).toEqual({ status: 'stopped' })
})

it.each(['error', 'connection', 'max_tokens'])(
  'sends the saved handover when native compact ends with %s',
  async (failure) => {
    const continued = Promise.withResolvers<void>()
    const off = manager.onTurnEnd((event) => {
      if (event.origins.includes('handover')) continued.resolve()
    })
    const prompt = ControlledAgent.prototype.prompt
    vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(function (
      this: ControlledAgent,
      text,
      images
    ) {
      if (text === '/compact' && failure === 'max_tokens')
        return Promise.resolve({ stopReason: 'max_tokens' })
      if (text === '/compact')
        return Promise.reject(
          new Error(failure === 'connection' ? 'Connection closed' : 'Compact refused')
        )
      return prompt.call(this, text, images)
    })
    const result = await manager.compact('s')
    if (result.mode !== 'handover' || !result.file) throw new Error('Expected handover')
    await manager.transition('s', async () => {})
    await continued.promise
    off()
    await manager.transition('s', async () => {})
    expect(ControlledAgent.sent).toHaveLength(2)
    expect(store.get().pendingPrompts).toEqual([])
    expect(ControlledAgent.sent.at(-1)?.text).toContain(await readFile(result.file, 'utf8'))
    const chat = JSON.stringify(await manager.openSession('s'))
    expect(chat).toContain(
      failure === 'max_tokens' ? t('compact.nativeInterrupted') : 'Compaction failed:'
    )
    expect(chat).not.toContain('Compaction failed: max_tokens')
    expect(store.get().sessions).toHaveLength(1)
  }
)

it('accepts operator messages from the start and sends them after the handover continuation', async () => {
  const gate = ControlledAgent.hold('prompt')
  const done = Promise.withResolvers<void>()
  let userTurns = 0
  const off = manager.onTurnEnd((event) => {
    if (event.origins.includes('user') && ++userTurns === 2) done.resolve()
  })
  const compacted = manager.compact('s')
  expect(await manager.sendPrompt('s', 'First queued work')).toMatchObject({ queued: true })
  await gate.reached.promise
  const native = ControlledAgent.hold('prompt')
  gate.release.resolve()
  await native.reached.promise
  expect(await manager.sendPrompt('s', 'Second queued work')).toMatchObject({ queued: true })
  expect(ControlledAgent.sent).toHaveLength(2)
  native.release.resolve()
  await compacted
  await done.promise
  off()
  await manager.transition('s', async () => {})
  const prompts = ControlledAgent.sent.map(({ text }) => text)
  expect(prompts[1]).toBe('/compact')
  expect(prompts[2]).toContain(t('prompts.continueAfterCompact'))
  expect(prompts.slice(3)).toEqual(['First queued work', 'Second queued work'])
  expect(store.get().sessions).toHaveLength(1)
})

it('Stop during native compact keeps the saved handover in the file without sending it', async () => {
  const first = ControlledAgent.hold('prompt')
  const compacted = manager.compact('s')
  await first.reached.promise
  const native = ControlledAgent.hold('prompt')
  first.release.resolve()
  await native.reached.promise
  await manager.cancel('s')
  native.release.resolve()
  expect(await compacted).toEqual({ mode: 'cancelled' })
  await manager.transition('s', async () => {})
  expect(ControlledAgent.sent).toHaveLength(2)
  const file = store.get().sessions[0].handoverFile
  if (!file) throw new Error('Missing handover')
  expect((await readFile(file, 'utf8')).length).toBeGreaterThanOrEqual(200)
  expect(store.get().pendingPrompts).toEqual([])
  expect(store.get().sessions[0].promptOrigins[0].compactOutcome?.status).toBe('stopped')
  const chat = JSON.stringify(await manager.openSession('s'))
  expect(chat).toContain(t('compact.savedStopped', { file }))
  expect(chat).not.toContain('Compaction failed: cancelled')
})

it.each(['queued', 'dispatched', 'ending'] as const)(
  'quit with native compact %s resumes the saved handover exactly once',
  async (phase) => {
    const first = ControlledAgent.hold('prompt')
    const compacted = manager.compact('s')
    const rejected = expect(compacted).rejects.toThrow()
    await first.reached.promise
    const native = ControlledAgent.hold('prompt')
    const off = manager.beforeDispatch(async (id, ids) => {
      if (
        phase === 'queued' &&
        id === 's' &&
        store.get().pendingPrompts.some((p) => ids.includes(p.id) && p.text === '/compact')
      )
        manager.prepareQuit()
    })
    first.release.resolve()
    if (phase !== 'queued') {
      await native.reached.promise
      if (phase === 'ending') native.release.resolve()
      manager.prepareQuit()
    }
    await rejected
    off()
    await manager.shutdown()
    store = new StateStore(join(root, 'state.json'))
    const file = store.get().sessions[0].handoverFile
    if (!file) throw new Error('Missing handover')
    const text = await readFile(file, 'utf8')
    expect(store.get().sessions[0].promptOrigins[0].compactOutcome?.status).toBe('stopped')
    ControlledAgent.gates.clear()
    ControlledAgent.sent = []
    manager = makeManager()
    await manager.resumeAfterLaunch()
    await manager.transition('s', async () => {})
    expect(ControlledAgent.sent.map((p) => p.text)).toEqual([
      `${text}\n\n${t('prompts.continueAfterCompact')}`
    ])
    expect(store.get().pendingPrompts).toEqual([])
  }
)

it('deleting queued native compact keeps the handover in its file and explains it', async () => {
  const first = ControlledAgent.hold('prompt')
  const compacted = manager.compact('s')
  await first.reached.promise
  const off = manager.beforeDispatch(async (id, ids) => {
    const prompt = store
      .get()
      .pendingPrompts.find((p) => ids.includes(p.id) && p.text === '/compact')
    if (prompt) await manager.deletePrompt(id, prompt.id)
  })
  first.release.resolve()
  expect(await compacted).toEqual({ mode: 'cancelled' })
  off()
  const file = store.get().sessions[0].handoverFile
  if (!file) throw new Error('Missing handover')
  expect((await readFile(file, 'utf8')).length).toBeGreaterThanOrEqual(200)
  expect(JSON.stringify(await manager.openSession('s'))).toContain(
    t('compact.savedStopped', { file })
  )
  expect(ControlledAgent.sent).toHaveLength(1)
  expect(store.get().pendingPrompts).toEqual([])
})

it.each(['cancel', 'enqueue', 'offline', 'asleep'] as const)(
  'keeps the saved continuation ahead of operator work through %s recovery cleanup',
  async (path) => {
    const first = ControlledAgent.hold('prompt')
    const compacted = manager.compact('s')
    await first.reached.promise
    await manager.sendPrompt('s', 'operator work')
    const done = Promise.withResolvers<void>()
    let turns = 0
    const off = manager.onTurnEnd(async (event) => {
      if (event.origins.includes('user')) done.resolve()
      if (!event.origins.includes('compact') || ++turns !== 2) return
      if (path === 'cancel') await manager.cancel('s')
      if (path === 'enqueue') await manager.sendPrompt('s', 'more work')
      if (path === 'offline') manager.setRecoveryAvailability(false, true)
      if (path === 'asleep') manager.setRecoveryAvailability(true, false)
    })
    first.release.resolve()
    await compacted
    await manager.transition('s', async () => {})
    if (path === 'offline' || path === 'asleep') {
      expect(ControlledAgent.sent).toHaveLength(2)
      expect(store.get().pendingPrompts.map((p) => p.origin)).toEqual(['handover', 'user'])
      manager.setRecoveryAvailability(true, true)
    }
    if (path === 'cancel') {
      expect(ControlledAgent.sent).toHaveLength(2)
      await manager.sendPrompt('s', 'resume work')
    }
    await done.promise
    await manager.transition('s', async () => {})
    off()
    const prompts = ControlledAgent.sent.map((p) => p.text)
    if (path === 'cancel') {
      expect(prompts[2]).toContain('operator work')
      expect(prompts[2]).not.toContain(t('prompts.continueAfterCompact'))
    } else {
      expect(prompts[2]).toContain(t('prompts.continueAfterCompact'))
      expect(prompts[3]).toBe('operator work')
    }
  }
)

it.each(['cancel', 'delete', 'wake', 'restart', 'no-retry', 'enqueue', 'retry'] as const)(
  'handles a failed handover through %s',
  async (path) => {
    if (path === 'retry') vi.useFakeTimers()
    const failed = Promise.withResolvers<void>()
    const finished = Promise.withResolvers<void>()
    let rejected = false
    const prompt = ControlledAgent.prototype.prompt
    vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(function (
      this: ControlledAgent,
      text,
      images
    ) {
      if (text.includes(t('prompts.continueAfterCompact')) && !rejected) {
        rejected = true
        return Promise.reject(
          new Error(path === 'no-retry' ? 'Invalid request' : 'Connection closed')
        )
      }
      return prompt.call(this, text, images)
    })
    const off = manager.onTurnEnd((event) => {
      if (event.origins.includes('handover') && event.error) failed.resolve()
      if (event.origins.includes('handover') && !event.error) finished.resolve()
    })
    await manager.compact('s')
    await failed.promise
    await manager.transition('s', async () => {})
    if (path !== 'no-retry')
      expect(store.get().pendingPrompts.map((p) => p.origin)).toEqual(['handover'])
    if (['cancel', 'wake', 'restart'].includes(path)) await manager.cancel('s')
    if (path === 'delete') await manager.deletePrompt('s', store.get().pendingPrompts[0].id)
    if (['cancel', 'delete', 'wake', 'restart', 'no-retry'].includes(path)) {
      expect(store.get().pendingPrompts).toEqual([])
      const file = store.get().sessions[0].handoverFile
      if (!file) throw new Error('Missing handover')
      expect((await readFile(file, 'utf8')).length).toBeGreaterThanOrEqual(200)
      expect(JSON.stringify(events)).toContain(t('compact.savedStopped', { file }))
      if (path === 'wake') {
        manager.setRecoveryAvailability(false, false)
        manager.setRecoveryAvailability(true, true)
      }
      if (path === 'restart') {
        await manager.shutdown()
        store = new StateStore(join(root, 'state.json'))
        manager = makeManager()
        await manager.resumeAfterLaunch()
      }
      await manager.transition('s', async () => {})
      expect(ControlledAgent.sent).toHaveLength(2)
      await reply('operator work')
      expect(ControlledAgent.sent[2].text).toBe('operator work')
    } else {
      if (path === 'enqueue') await manager.sendPrompt('s', 'operator work')
      else await vi.advanceTimersByTimeAsync(1000)
      await finished.promise
      await manager.transition('s', async () => {})
      expect(ControlledAgent.sent[2].text).toContain(t('prompts.continueAfterCompact'))
      expect(ControlledAgent.sent.map((p) => p.text)).not.toContain(t('prompts.continue'))
    }
    off()
  }
)

it('Stop while saving the handover keeps the file without dispatching more work', async () => {
  const reached = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const save = handoverFiles.saveHandover
  vi.spyOn(handoverFiles, 'saveHandover').mockImplementation(async (...args) => {
    reached.resolve()
    await release.promise
    return save(...args)
  })
  const compacted = manager.compact('s')
  await reached.promise
  await manager.cancel('s')
  release.resolve()
  expect(await compacted).toEqual({ mode: 'cancelled' })
  await manager.transition('s', async () => {})
  expect(ControlledAgent.sent).toHaveLength(1)
  expect(store.get().pendingPrompts).toEqual([])
  const file = store.get().sessions[0].handoverFile
  if (!file) throw new Error('Missing handover')
  expect((await readFile(file, 'utf8')).length).toBeGreaterThanOrEqual(200)
  expect(JSON.stringify(await manager.openSession('s'))).toContain(
    t('compact.savedStopped', { file })
  )
})

it('quit during the handover answer resumes interrupted work without resending the handover', async () => {
  const reached = Promise.withResolvers<void>()
  const off = manager.beforeDispatch(async (_id, ids) => {
    if (store.get().pendingPrompts.some((p) => ids.includes(p.id) && p.origin === 'handover')) {
      ControlledAgent.hold('prompt')
      reached.resolve()
    }
  })
  await manager.compact('s')
  await reached.promise
  const gate = ControlledAgent.gates.get('prompt')
  if (!gate) throw new Error('Missing prompt gate')
  await gate.reached.promise
  expect(store.get().pendingPrompts[0]).toMatchObject({ origin: 'handover', status: 'dispatched' })
  ControlledAgent.instances.at(-1)?.say('Continuing the work')
  manager.prepareQuit()
  await manager.shutdown()
  off()
  store = new StateStore(join(root, 'state.json'))
  ControlledAgent.gates.clear()
  ControlledAgent.sent = []
  manager = makeManager()
  await manager.resumeAfterLaunch()
  await manager.transition('s', async () => {})
  expect(ControlledAgent.sent.map((p) => p.text)).toEqual([t('prompts.continue')])
  expect(store.get().pendingPrompts).toEqual([])
})

it('operator compact resets exhaustion and the retry budget', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const prompt = vi.spyOn(ControlledAgent.prototype, 'prompt').mockImplementation(async function (
    this: ControlledAgent
  ) {
    this.emit('exit', 3, new Error('Agent process exited'))
    throw new Error('Agent process exited')
  })
  await reply('work')
  for (const delay of [1000, 3000, 9000]) {
    const settled = new Promise<void>((resolve) => {
      const off = manager.onTurnEnd(() => {
        off()
        resolve()
      })
    })
    await vi.advanceTimersByTimeAsync(delay)
    await settled
    await manager.transition('s', async () => {})
  }
  expect(store.get().sessions[0].recoveryExhausted).toBe(true)
  prompt.mockRestore()
  const continued = new Promise<void>((resolve) => {
    const off = manager.onTurnEnd((event) => {
      if (event.origins.includes('handover')) {
        off()
        resolve()
      }
    })
  })
  await manager.compact('s')
  expect(store.get().sessions[0].recoveryExhausted).toBe(false)
  await continued
  await manager.transition('s', async () => {})
  expect(store.get().sessions[0].recoveryExhausted).toBe(false)
  expect(store.get().pendingPrompts).toEqual([])
  expect(ControlledAgent.sent.at(-1)?.text).toContain(t('prompts.continueAfterCompact'))
  const crash = vi
    .spyOn(ControlledAgent.prototype, 'prompt')
    .mockRejectedValue(new Error('Connection reset'))
  const failed = new Promise<void>((resolve) => {
    const off = manager.onTurnEnd(() => {
      off()
      resolve()
    })
  })
  await manager.enqueue('s', { origin: 'message', text: 'helper work', startsTurn: true })
  await failed
  await manager.transition('s', async () => {})
  expect(store.get().sessions[0].recoveryExhausted).toBe(false)
  const retried = new Promise<void>((resolve) => {
    const off = manager.onTurnEnd(() => {
      off()
      resolve()
    })
  })
  await vi.advanceTimersByTimeAsync(1000)
  await retried
  await manager.transition('s', async () => {})
  expect(crash).toHaveBeenCalledTimes(2)
})

it('cancel with a saved handover drops only queued handover prompts', async () => {
  await reply('work')
  manager.setRecoveryAvailability(true, false)
  await manager.compact('s')
  await manager.enqueue('s', { origin: 'message', text: 'Keep helper work', startsTurn: true })
  await manager.sendPrompt('s', 'Keep operator work')
  expect(store.get().pendingPrompts.some((prompt) => prompt.origin === 'handover')).toBe(true)
  const kept = store.get().pendingPrompts.filter((prompt) => prompt.origin !== 'handover')
  expect(kept.map((prompt) => prompt.text)).toEqual(['Keep helper work', 'Keep operator work'])
  await manager.cancel('s')
  expect(store.get().pendingPrompts).toEqual(kept)
  const file = store.get().sessions[0].handoverFile
  if (!file) throw new Error('Missing saved handover')
  expect((await readFile(file, 'utf8')).length).toBeGreaterThanOrEqual(200)
})

it.each(['save', 'cancel', 'delete', 'reload'] as const)(
  'holds the handover after compact until edit %s',
  async (action) => {
    const first = ControlledAgent.hold('prompt')
    const compacted = manager.compact('s')
    await first.reached.promise
    const native = ControlledAgent.hold('prompt')
    first.release.resolve()
    await native.reached.promise
    const handover = store.get().pendingPrompts.find((p) => p.origin === 'handover')
    const file = store.get().sessions[0].handoverFile
    if (!handover || !file) throw new Error('Missing handover')
    const original = await readFile(file, 'utf8')
    expect(handover.text).toBe(original)
    await manager.setPromptEditing('s', handover.id, true)
    await manager.sendPrompt('s', 'Queued work')
    native.release.resolve()
    await compacted
    await manager.transition('s', async () => {})
    expect(ControlledAgent.sent).toHaveLength(2)
    const finished = Promise.withResolvers<void>()
    const off = manager.onTurnEnd((event) => {
      if (event.origins.includes('user')) finished.resolve()
    })
    try {
      if (action === 'save') await manager.editPrompt('s', handover.id, '# Corrected handover')
      else if (action === 'cancel') await manager.setPromptEditing('s', handover.id, false)
      else if (action === 'reload') await manager.releasePromptEdits()
      else await manager.deletePrompt('s', handover.id)
      await finished.promise
      expect(await readFile(file, 'utf8')).toBe(
        action === 'save' ? '# Corrected handover' : original
      )
      expect(ControlledAgent.sent.map((p) => p.text).slice(2)).toEqual(
        action === 'delete'
          ? ['Queued work']
          : [
              `${action === 'save' ? '# Corrected handover' : handover.text}\n\n${t('prompts.continueAfterCompact')}`,
              'Queued work'
            ]
      )
    } finally {
      off()
    }
  }
)

it('saves edits during native compact and keeps a failed save held for retry', async () => {
  const first = ControlledAgent.hold('prompt')
  const compacted = manager.compact('s')
  await first.reached.promise
  const native = ControlledAgent.hold('prompt')
  first.release.resolve()
  await native.reached.promise
  const handover = store.get().pendingPrompts.find((p) => p.origin === 'handover')
  const file = store.get().sessions[0].handoverFile
  if (!handover || !file) throw new Error('Missing handover')
  await manager.setPromptEditing('s', handover.id, true)
  await manager.editPrompt('s', handover.id, '# First correction')
  expect(await readFile(file, 'utf8')).toBe('# First correction')
  expect(ControlledAgent.sent).toHaveLength(2)
  await manager.setPromptEditing('s', handover.id, true)
  const write = vi
    .spyOn(handoverFiles, 'writeHandover')
    .mockRejectedValueOnce(new Error('Disk unavailable'))
  await expect(manager.editPrompt('s', handover.id, '# Final correction')).rejects.toThrow(
    'Disk unavailable'
  )
  expect(store.get().pendingPrompts.find((p) => p.id === handover.id)?.text).toBe(
    '# First correction'
  )
  native.release.resolve()
  await compacted
  await manager.transition('s', async () => {})
  expect(ControlledAgent.sent).toHaveLength(2)
  const finished = Promise.withResolvers<void>()
  const off = manager.onTurnEnd((event) => {
    if (event.origins.includes('handover')) finished.resolve()
  })
  try {
    await manager.editPrompt('s', handover.id, '# Final correction')
    await finished.promise
    expect(await readFile(file, 'utf8')).toBe('# Final correction')
    expect(ControlledAgent.sent.at(-1)?.text).toBe(
      `# Final correction\n\n${t('prompts.continueAfterCompact')}`
    )
  } finally {
    off()
    write.mockRestore()
  }
})

it.each(['release', 'delete'] as const)(
  'drains after a %s during a handover write',
  async (action) => {
    const first = ControlledAgent.hold('prompt')
    const compacted = manager.compact('s')
    await first.reached.promise
    const native = ControlledAgent.hold('prompt')
    first.release.resolve()
    await native.reached.promise
    const handover = store.get().pendingPrompts.find((p) => p.origin === 'handover')
    if (!handover) throw new Error('Missing handover')
    await manager.setPromptEditing('s', handover.id, true)
    await manager.sendPrompt('s', 'Queued work')
    native.release.resolve()
    await compacted
    await manager.transition('s', async () => {})
    const write = Promise.withResolvers<void>()
    const spy = vi.spyOn(handoverFiles, 'writeHandover').mockReturnValueOnce(write.promise)
    const saving = manager.editPrompt('s', handover.id, '# Corrected')
    if (action === 'release') await manager.setPromptEditing('s', handover.id, false)
    else await manager.deletePrompt('s', handover.id)
    expect(ControlledAgent.sent).toHaveLength(2)
    write.resolve()
    await saving
    await manager.transition('s', async () => {})
    expect(ControlledAgent.sent[2]?.text).toBe(
      action === 'delete' ? 'Queued work' : `# Corrected\n\n${t('prompts.continueAfterCompact')}`
    )
    expect(store.get().pendingPrompts.find((p) => p.id === handover.id)).toBeUndefined()
    spy.mockRestore()
  }
)

async function compactHoldingHandover(): Promise<{
  handoverId: string
  finish: () => Promise<void>
}> {
  const first = ControlledAgent.hold('prompt')
  const compacted = manager.compact('s')
  await first.reached.promise
  const native = ControlledAgent.hold('prompt')
  first.release.resolve()
  await native.reached.promise
  const handover = store.get().pendingPrompts.find((p) => p.origin === 'handover')
  if (!handover) throw new Error('Missing handover')
  return {
    handoverId: handover.id,
    finish: async () => {
      native.release.resolve()
      await compacted
      await manager.transition('s', async () => {})
    }
  }
}

it('a failed handover save releases the hold editPrompt took and the queue continues', async () => {
  const { handoverId, finish } = await compactHoldingHandover()
  vi.spyOn(handoverFiles, 'writeHandover').mockRejectedValueOnce(new Error('Disk unavailable'))
  await expect(manager.editPrompt('s', handoverId, '# X')).rejects.toThrow('Disk unavailable')
  await finish()
  expect(ControlledAgent.sent.length).toBeGreaterThan(2)
})

it('a failed handover save after a renderer reload does not strand the queued messages', async () => {
  const { handoverId, finish } = await compactHoldingHandover()
  await manager.setPromptEditing('s', handoverId, true)
  await manager.sendPrompt('s', 'Queued work')
  const write = Promise.withResolvers<void>()
  vi.spyOn(handoverFiles, 'writeHandover').mockImplementationOnce(async () => {
    await write.promise
    throw new Error('Disk unavailable')
  })
  const saving = expect(manager.editPrompt('s', handoverId, '# Correction')).rejects.toThrow(
    'Disk unavailable'
  )
  await manager.releasePromptEdits()
  write.resolve()
  await saving
  await finish()
  expect(store.get().pendingPrompts.find((p) => p.origin === 'handover')?.status).toBe('dispatched')
  expect(ControlledAgent.sent.length).toBeGreaterThan(2)
})

it('a failed handover save keeps the hold while the renderer still has the edit open', async () => {
  const { handoverId, finish } = await compactHoldingHandover()
  await manager.setPromptEditing('s', handoverId, true)
  vi.spyOn(handoverFiles, 'writeHandover').mockRejectedValueOnce(new Error('Disk unavailable'))
  await expect(manager.editPrompt('s', handoverId, '# X')).rejects.toThrow('Disk unavailable')
  await finish()
  expect(ControlledAgent.sent).toHaveLength(2)
  await manager.setPromptEditing('s', handoverId, false)
  expect(ControlledAgent.sent.length).toBeGreaterThan(2)
})
