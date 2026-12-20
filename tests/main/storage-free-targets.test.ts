import { mkdir, mkdtemp, readdir, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ADVICE_AGES } from '../../src/shared/storage'
import { freeTarget, type FreeDeps } from '../../src/main/storage/free-targets'
import { recycler } from '../../src/main/held-deletes'
import { moveToTrash } from '../../src/main/trash'
import { t } from '../../src/renderer/src/strings/t'
import { defaultState } from '../../src/main/store'
import type { AppState } from '../../src/shared/types'
import { sessionOf, taskOf } from '../fixtures/session'

const UUID = '01a1ca51-9a40-73f0-bd7a-437dd72d4507'
const OLD = new Date('2026-01-01')

let root = ''
let state: AppState
let live: Set<string>

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'moly-free-')))
  await mkdir(join(root, 'Trash'))
  state = defaultState()
  state.projects = [
    {
      id: 'project',
      spaceId: state.spaces[0].id,
      name: 'R',
      slug: 'r',
      repoPath: '/r',
      secrets: [],
      overrides: {}
    }
  ]
  live = new Set()
})
afterEach(() => rm(root, { recursive: true, force: true }))

function deps(over: Partial<FreeDeps> = {}): FreeDeps {
  return {
    state: () => state,
    live: () => live,
    now: () => Date.parse('2026-11-16T12:00:00.000Z'),
    folders: {
      worktrees: join(root, 'worktrees'),
      accounts: join(root, 'accounts'),
      spaces: join(root, 'spaces'),
      checkpoints: join(root, 'checkpoints')
    },
    trash: (path) => moveToTrash(path, join(root, 'Trash')),
    home: root,
    platform: 'mac',
    removeWorktree: vi.fn(async () => ({ removed: true })),
    withTaskWrite: (_taskId, fn) => fn(),
    packagesFreed: vi.fn(),
    ...over
  }
}

async function idleWorktree(id: string): Promise<string> {
  const path = join(root, 'worktrees', 'space', 'r', id)
  await mkdir(join(path, 'node_modules', 'pkg'), { recursive: true })
  await writeFile(join(path, 'node_modules', 'pkg', 'index.js'), 'x')
  await writeFile(join(path, 'main.ts'), 'x')
  state.tasks.push(taskOf(id, { worktreePath: path, createdAt: '2026-10-01T00:00:00.000Z' }))
  return path
}

it('deletes only the packages folder of an idle worktree and marks it for an install', async () => {
  const path = await idleWorktree('a')
  const d = deps()
  await expect(freeTarget(d, 'packages', 'a', ADVICE_AGES)).resolves.toBe('Downloaded packages · a')
  expect(existsSync(join(path, 'node_modules'))).toBe(false)
  expect(existsSync(join(path, 'main.ts'))).toBe(true)
  expect(d.packagesFreed).toHaveBeenCalledWith('a')
  expect(await readdir(join(root, 'Trash'))).toEqual([])
})

it('keeps packages a session started using after the advice, and a linked packages folder', async () => {
  const path = await idleWorktree('a')
  state.sessions = [sessionOf('s', { taskId: 'a', lastActiveAt: '2026-10-01T00:00:00.000Z' })]
  live.add('s')
  await expect(freeTarget(deps(), 'packages', 'a', ADVICE_AGES)).rejects.toThrow('changed')
  live.clear()
  await rm(join(path, 'node_modules'), { recursive: true })
  await mkdir(join(root, 'shared-modules'))
  await symlink(join(root, 'shared-modules'), join(path, 'node_modules'))
  await expect(freeTarget(deps(), 'packages', 'a', ADVICE_AGES)).rejects.toThrow('changed')
  expect(existsSync(join(root, 'shared-modules'))).toBe(true)
})

it('removes a merged worktree only through the worktree removal, and says why it was kept', async () => {
  await idleWorktree('a')
  const removeWorktree = vi.fn(async () => ({ removed: false, reason: 'Uncommitted files.' }))
  await expect(freeTarget(deps({ removeWorktree }), 'worktrees', 'a', ADVICE_AGES)).rejects.toThrow(
    'Uncommitted files.'
  )
  expect(removeWorktree).toHaveBeenCalledWith('a')
  state.settings.mergePolicy = 'direct'
  removeWorktree.mockClear()
  await expect(freeTarget(deps({ removeWorktree }), 'worktrees', 'a', ADVICE_AGES)).rejects.toThrow(
    'changed'
  )
  expect(removeWorktree).not.toHaveBeenCalled()
})

async function chatLog(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true })
  const path = join(dir, `rollout-2026-01-01T00-00-00-${UUID}.jsonl`)
  await writeFile(path, 'chat')
  await utimes(path, OLD, OLD)
  return path
}

it('moves an old chat log to the Trash, from an account or an isolated space', async () => {
  const path = await chatLog(join(root, 'accounts', 'codex', 'acct', 'sessions', '2026'))
  await expect(freeTarget(deps(), 'chats', path, ADVICE_AGES)).resolves.toBe(
    `~/accounts/codex/acct/sessions/2026/rollout-2026-01-01T00-00-00-${UUID}.jsonl`
  )
  expect(existsSync(path)).toBe(false)
  expect(await readdir(join(root, 'Trash'))).toEqual([`rollout-2026-01-01T00-00-00-${UUID}.jsonl`])

  const spaced = await chatLog(join(root, 'spaces', 'own', 'history', 'archived_sessions'))
  await freeTarget(deps(), 'chats', spaced, ADVICE_AGES)
  expect(existsSync(spaced)).toBe(false)
  expect(await readdir(join(root, 'Trash'))).toHaveLength(2)
})

it('keeps a chat log Moly shows again, one reached through a link, or one written lately', async () => {
  const path = await chatLog(join(root, 'accounts', 'codex', 'acct', 'sessions'))
  state.sessions = [sessionOf('s', { acpSessionId: UUID, agent: 'codex' })]
  await expect(freeTarget(deps(), 'chats', path, ADVICE_AGES)).rejects.toThrow('changed')
  state.sessions = []

  const agentHome = await chatLog(join(root, '.codex', 'sessions'))
  await mkdir(join(root, 'accounts', 'codex', 'linked'), { recursive: true })
  await symlink(
    join(root, '.codex', 'sessions'),
    join(root, 'accounts', 'codex', 'linked', 'sessions')
  )
  const throughLink = join(
    root,
    'accounts',
    'codex',
    'linked',
    'sessions',
    `rollout-2026-01-01T00-00-00-${UUID}.jsonl`
  )
  await expect(freeTarget(deps(), 'chats', throughLink, ADVICE_AGES)).rejects.toThrow('changed')
  expect(existsSync(agentHome)).toBe(true)

  await utimes(path, new Date(), new Date())
  await expect(freeTarget(deps(), 'chats', path, ADVICE_AGES)).rejects.toThrow('changed')
  expect(await readdir(join(root, 'Trash'))).toEqual([])
})

it('never frees a file Moly did not create, even when asked by path', async () => {
  const settings = join(root, 'accounts', 'claude', 'acct', 'settings.json')
  await mkdir(join(root, 'accounts', 'claude', 'acct'), { recursive: true })
  await writeFile(settings, '{}')
  await utimes(settings, OLD, OLD)
  await expect(freeTarget(deps(), 'chats', settings, ADVICE_AGES)).rejects.toThrow('changed')
  await expect(
    freeTarget(deps(), 'checkpoints', join(root, 'accounts'), ADVICE_AGES)
  ).rejects.toThrow('changed')
  expect(existsSync(settings)).toBe(true)
})

it('moves rewind points of a task still on the board while its writes wait', async () => {
  const emptied = join(root, 'checkpoints', 'emptied')
  await mkdir(emptied, { recursive: true })
  state.tasks.push(taskOf('emptied'))
  const writing: string[] = []
  const d = deps({
    withTaskWrite: async (taskId, fn) => {
      writing.push(taskId)
      const freed = await fn()
      expect(existsSync(emptied)).toBe(false)
      return freed
    }
  })
  await freeTarget(d, 'checkpoints', emptied, ADVICE_AGES)
  expect(writing).toEqual(['emptied'])
})

it('moves rewind points of a deleted chat to the Trash, never those of a chat still shown', async () => {
  const gone = join(root, 'checkpoints', 'gone-task')
  const kept = join(root, 'checkpoints', 'kept-task')
  for (const dir of [gone, kept]) {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'turn.json'), '{}')
  }
  state.sessions = [sessionOf('s', { taskId: 'kept-task' })]
  await expect(freeTarget(deps(), 'checkpoints', kept, ADVICE_AGES)).rejects.toThrow('changed')
  await expect(freeTarget(deps(), 'checkpoints', gone, ADVICE_AGES)).resolves.toBe(
    '~/checkpoints/gone-task'
  )
  expect(await readdir(join(root, 'Trash'))).toEqual(['gone-task'])
  expect(existsSync(kept)).toBe(true)
})

it('hands the chat log and the rewind folder to the system recycle, and says when it refuses', async () => {
  const path = await chatLog(join(root, 'accounts', 'codex', 'acct', 'sessions'))
  const gone = join(root, 'checkpoints', 'gone-task')
  await mkdir(gone, { recursive: true })
  const recycled: string[] = []
  const trash = vi.fn(async (item: string) => {
    recycled.push(item)
    await rm(item, { recursive: true })
  })
  await freeTarget(deps({ trash }), 'chats', path, ADVICE_AGES)
  await freeTarget(deps({ trash }), 'checkpoints', gone, ADVICE_AGES)
  expect(recycled).toEqual([path, gone])

  const kept = await chatLog(join(root, 'accounts', 'codex', 'other', 'sessions'))
  const refusing = recycler(() => Promise.reject(new Error('no recycle bin')))
  await expect(freeTarget(deps({ trash: refusing }), 'chats', kept, ADVICE_AGES)).rejects.toThrow(
    t('storage.recycleFailed', { path: kept })
  )
  expect(existsSync(kept)).toBe(true)
})
