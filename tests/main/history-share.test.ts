import {
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  readlink,
  realpath,
  rm,
  stat,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  CLAUDE_HISTORY_DIRS,
  CODEX_HISTORY_DIRS,
  shareHistory
} from '../../src/main/accounts/history-share'
import { AcpSession } from '../../src/main/agents/acp-session'
import { SessionManager } from '../../src/main/agents/session-manager'
import { PromptImageStash } from '../../src/main/agents/prompt-images'
import { StateStore } from '../../src/main/store'
import { textOf } from '../../src/shared/content'
import { sessionOf, taskOf } from '../fixtures/session'
import { fakeAgentCommand } from '../fixtures/fake-agent-command'
import { t } from '../../src/renderer/src/strings/t'

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, stat: vi.fn(actual.stat), realpath: vi.fn(actual.realpath) }
})
const system = vi.hoisted(() => ({ platform: 'mac' as 'mac' | 'windows' }))
vi.mock('../../src/main/platform', () => ({
  get platform() {
    return system.platform
  }
}))
vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
let root: string
let account: string
let shared: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'history-share-'))
  account = join(root, 'account')
  shared = join(root, 'shared')
  await mkdir(account)
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})
it('fresh dirs get symlinks; sessions stays untouched; a second call links nothing', async () => {
  await mkdir(join(account, 'sessions'))
  await writeFile(join(account, 'sessions', 'keep'), 'keep')
  expect(await shareHistory(account, shared)).toEqual({ conflicts: [] })
  for (const dir of CLAUDE_HISTORY_DIRS)
    expect(await readlink(join(account, dir))).toBe(join(shared, dir))
  expect(await readFile(join(account, 'sessions', 'keep'), 'utf8')).toBe('keep')
  expect(await shareHistory(account, shared)).toEqual({ conflicts: [] })
})
it('merges accounts sharing a project slug and preserves clashes in merge-pending', async () => {
  for (const [dir, name] of [
    [account, 'a'],
    [join(root, 'other'), 'b']
  ]) {
    await mkdir(join(dir, 'projects', '-repo'), { recursive: true })
    await writeFile(join(dir, 'projects', '-repo', `${name}.jsonl`), name)
    await writeFile(join(dir, 'projects', '-repo', 'same.jsonl'), name)
    const result = await shareHistory(dir, shared)
    if (name === 'b') {
      expect(result.conflicts).toHaveLength(1)
      expect(
        await readFile(join(dir, 'projects.moly-merge-pending', '-repo', 'same.jsonl'), 'utf8')
      ).toBe('b')
    }
  }
  expect(await readFile(join(account, 'projects', '-repo', 'b.jsonl'), 'utf8')).toBe('b')
  expect(await readFile(join(shared, 'projects', '-repo', 'same.jsonl'), 'utf8')).toBe('a')
})
it('rejects a link elsewhere without repointing it', async () => {
  const elsewhere = join(root, 'elsewhere')
  await symlink(elsewhere, join(account, 'projects'))
  await expect(shareHistory(account, shared)).rejects.toThrow('is linked to')
  expect(await readlink(join(account, 'projects'))).toBe(elsewhere)
})

it('the fake adapter cannot load another account history until it is shared', async () => {
  vi.stubEnv('MOLY_AGENT_COMMAND', fakeAgentCommand())
  const adapters: AcpSession[] = []
  async function start(configDir: string): Promise<AcpSession> {
    const adapter = await AcpSession.spawn({
      kind: 'claude',
      cwd: root,
      pathValue: process.env['PATH'] ?? '',
      nodeRunner: process.execPath,
      baseEnv: {
        PATH: process.env['PATH'],
        CLAUDE_CONFIG_DIR: configDir
      },
      onPermission: async () => ({ outcome: { outcome: 'cancelled' } })
    })
    adapters.push(adapter)
    await adapter.initialize()
    return adapter
  }
  try {
    await shareHistory(account, shared)
    const a = await start(account)
    const { sessionId } = await a.newSession()
    await a.prompt('earlier detail')
    await a.dispose()
    const other = join(root, 'other')
    await mkdir(other)
    const b = await start(other)
    await expect(b.loadSession(sessionId)).rejects.toThrow('Session not found')
    await b.dispose()
    await shareHistory(other, shared)
    const next = await start(other)
    const replay: string[] = []
    next.on('update', ({ update }) => {
      if (update.sessionUpdate === 'user_message_chunk' && update.content.type === 'text')
        replay.push(update.content.text)
    })
    await next.loadSession(sessionId)
    expect(replay).toEqual(['earlier detail'])
    await expect(next.prompt('continue')).resolves.toEqual({ stopReason: 'end_turn' })
  } finally {
    await Promise.all(adapters.map((adapter) => adapter.dispose()))
    vi.unstubAllEnvs()
  }
})

it('rejects different devices before moving history', async () => {
  await mkdir(join(account, 'projects'))
  await writeFile(join(account, 'projects', 'history'), 'keep')
  const entry = await stat(account)
  vi.mocked(stat).mockResolvedValueOnce(Object.assign(entry, { dev: entry.dev + 1 }))
  try {
    await expect(shareHistory(account, shared)).rejects.toThrow(
      'Accounts folder and shared history are on different disks'
    )
    expect(await readFile(join(account, 'projects', 'history'), 'utf8')).toBe('keep')
  } finally {
    vi.restoreAllMocks()
  }
})

it('on Windows, an accounts folder on a network drive keeps its own history', async () => {
  await mkdir(join(account, 'projects'))
  await writeFile(join(account, 'projects', 'history'), 'keep')
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(realpath).mockImplementation(async (path) =>
    path === account ? '\\\\server\\share\\account' : actual.realpath(path)
  )
  system.platform = 'windows'
  try {
    await expect(shareHistory(account, shared)).rejects.toThrow(
      t('history.notShareable', { path: account })
    )
    expect((await lstat(join(account, 'projects'))).isSymbolicLink()).toBe(false)
    expect(await readFile(join(account, 'projects', 'history'), 'utf8')).toBe('keep')
  } finally {
    system.platform = 'mac'
    vi.mocked(realpath).mockImplementation(actual.realpath)
  }
})

it('concurrent account merges preserve both versions of a conflicting file', async () => {
  const other = join(root, 'other')
  for (const [dir, value] of [
    [account, 'A'],
    [other, 'B']
  ]) {
    await mkdir(join(dir, 'projects'), { recursive: true })
    await writeFile(join(dir, 'projects', 'same.jsonl'), value)
  }
  const results = await Promise.all([shareHistory(account, shared), shareHistory(other, shared)])
  const conflicts = results.flatMap((result) => result.conflicts)
  expect(conflicts).toHaveLength(1)
  const values = await Promise.all([
    readFile(join(shared, 'projects', 'same.jsonl'), 'utf8'),
    readFile(conflicts[0], 'utf8')
  ])
  expect(values.sort()).toEqual(['A', 'B'])
})

async function sessionFixture(): Promise<{
  store: StateStore
  manager: SessionManager
  other: string
  reply: (id: string, text: string) => Promise<void>
}> {
  vi.stubEnv('MOLY_AGENT_COMMAND', fakeAgentCommand())
  vi.stubEnv('MOLY_CLAUDE_BASE', shared)
  const other = join(root, 'other')
  await mkdir(other)
  const store = new StateStore(join(root, 'state.json'))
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
    for (const [id, configDir] of [
      ['A', account],
      ['B', other]
    ])
      d.aiAccounts.push({ id, label: id, vendor: 'claude', configDir, email: null, createdAt: '' })
  })
  const manager = new SessionManager({
    nodeRunner: process.execPath,
    agentLogs: { target: async () => null, remove: async () => {} },
    images: new PromptImageStash(join(root, 'prompt-images')),
    isOnline: () => true,
    memoryUsedPct: async () => 0,
    store,
    worktreeRoot: root,
    handoffsDir: join(root, 'handoffs'),
    notifier: { notify: () => {} },
    pathValue: async () => process.env['PATH'] ?? '',
    emit: () => {},
    gitEnv: async () => ({}),
    launchDeps: {
      baseEnv: {},
      provision: async () => {},
      hasRemote: async () => true,
      repoBaseRef: async () => 'refs/heads/main'
    }
  })
  async function reply(id: string, text: string): Promise<void> {
    const done = Promise.withResolvers<void>()
    const off = manager.onTurnEnd((event) => {
      if (event.sessionId === id) done.resolve()
    })
    try {
      await manager.sendPrompt(id, text)
      await done.promise
      await manager.transition(id, async () => {})
    } finally {
      off()
    }
  }
  return { store, manager, other, reply }
}

it("a paused session switches to B in place, loads A's chat through the shared base and B answers", async () => {
  const { store, manager, other, reply } = await sessionFixture()
  try {
    await reply('s', 'earlier')
    const { session: peer } = await manager.createSession('task', 'claude')
    await reply(peer.id, 'PID')
    store.update((d) => {
      d.sessions[0].pausedUntil = '2099-01-01T00:00:00Z'
      d.sessions[0].limitHit = {
        limitId: 'default:claude',
        at: '2030-01-01T00:00:00.000Z',
        window: null,
        resetsAt: '2099-01-01T00:00:00Z',
        estimated: false,
        error: 'limit'
      }
    })
    const continued = Promise.withResolvers<void>()
    const off = manager.onTurnEnd((event) => {
      if (event.sessionId === 's' && event.origins.includes('continue')) continued.resolve()
    })
    try {
      expect(await manager.switchAccount('s', 'B')).toEqual({ mode: 'load', sessionId: 's' })
      await continued.promise
      await manager.transition('s', async () => {})
    } finally {
      off()
    }
    await reply('s', 'ENV CLAUDE_CONFIG_DIR')
    await reply(peer.id, 'PID')
    const chat = (await manager.openSession('s')).flatMap((item) =>
      item.kind === 'user' || item.kind === 'agent' ? [textOf(item.content)] : []
    )
    expect(chat.filter((text) => text === 'echo: earlier')).toHaveLength(1)
    expect(chat).toContain('echo: Continue where you left off.')
    expect(chat).toContain(`env:CLAUDE_CONFIG_DIR=${other}`)
    expect(store.get().sessions[0]).toMatchObject({
      accountId: 'B',
      pausedUntil: null,
      limitHit: null
    })
    const pids = (await manager.openSession(peer.id))
      .flatMap((item) => (item.kind === 'agent' ? [textOf(item.content)] : []))
      .filter((text) => text.startsWith('pid:'))
    expect(pids).toHaveLength(2)
    expect(new Set(pids).size).toBe(1)
  } finally {
    await manager.shutdown()
    vi.unstubAllEnvs()
  }
})

it('repairs a deleted shared target without repointing its link', async () => {
  await shareHistory(account, shared)
  await rm(join(shared, 'projects'), { recursive: true })
  await shareHistory(account, shared)
  expect((await stat(join(account, 'projects'))).isDirectory()).toBe(true)
  expect(await readlink(join(account, 'projects'))).toBe(join(shared, 'projects'))
})

it('repairs a deleted shared target when another session keeps the account in use', async () => {
  const { store, manager, reply } = await sessionFixture()
  try {
    await reply('s', 'earlier')
    await rm(join(shared, 'projects'), { recursive: true })
    const { session } = await manager.createSession('task', 'claude', { accountId: 'A' })
    await reply(session.id, 'second turn')
    const chat = (await manager.openSession(session.id)).flatMap((item) =>
      item.kind === 'agent' ? [textOf(item.content)] : []
    )
    expect(chat).toContain('echo: second turn')
    expect(store.get().sessions.find((item) => item.id === session.id)?.status).not.toBe('error')
    expect((await stat(join(shared, 'projects'))).isDirectory()).toBe(true)
    expect(await readlink(join(account, 'projects'))).toBe(join(shared, 'projects'))
  } finally {
    await manager.shutdown()
    vi.unstubAllEnvs()
  }
})

it('Codex migrates both history directories, preserves conflicts and isolates credentials', async () => {
  for (const [dir, content] of [
    [account, 'first'],
    [join(root, 'second'), 'second']
  ]) {
    await mkdir(dir, { recursive: true })
    for (const name of ['auth.json', 'config.toml', 'state_5.sqlite'])
      await writeFile(join(dir, name), content)
    for (const name of CODEX_HISTORY_DIRS) {
      await mkdir(join(dir, name, '2026'), { recursive: true })
      await writeFile(join(dir, name, '2026', 'same.jsonl'), content)
      await writeFile(join(dir, name, '2026', content + '.jsonl'), content)
    }
    const result = await shareHistory(dir, shared, CODEX_HISTORY_DIRS)
    expect(result.conflicts).toHaveLength(content === 'first' ? 0 : 2)
    for (const name of ['auth.json', 'config.toml', 'state_5.sqlite'])
      expect(await readFile(join(dir, name), 'utf8')).toBe(content)
    for (const name of CODEX_HISTORY_DIRS) {
      expect(await readlink(join(dir, name))).toBe(join(shared, name))
      if (content === 'second')
        expect(
          await readFile(join(dir, name + '.moly-merge-pending', '2026', 'same.jsonl'), 'utf8')
        ).toBe('second')
    }
  }
  for (const name of CODEX_HISTORY_DIRS) {
    expect(await readFile(join(shared, name, '2026', 'same.jsonl'), 'utf8')).toBe('first')
    expect(await readFile(join(account, name, '2026', 'second.jsonl'), 'utf8')).toBe('second')
  }
  expect(await shareHistory(account, shared, CODEX_HISTORY_DIRS)).toEqual({
    conflicts: []
  })
  await expect(stat(join(shared, 'auth.json'))).rejects.toMatchObject({ code: 'ENOENT' })
})
