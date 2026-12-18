import {
  chmod,
  mkdtemp,
  mkdir,
  writeFile,
  readdir,
  rm,
  symlink,
  lstat,
  realpath
} from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  claudeLogPaths,
  listClaudeAccountDirs,
  removeClaudeLog
} from '../../src/main/agents/claude-log'
import { shareHistory, withSharedHistory } from '../../src/main/accounts/history-share'
import { defaultState } from '../../src/main/store'
import type { ClaudeHome } from '../../src/main/agents/agent-log'
import { t } from '../../src/renderer/src/strings/t'

vi.mock('electron', () => ({ app: { getPath: () => '/moly' } }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, readdir: vi.fn(actual.readdir) }
})
const id = '12345678-1234-1234-1234-123456789abc'
const other = '22345678-1234-1234-1234-123456789abc'
let root: string
let base: string
let account: string
let homes: ClaudeHome[]
const put = async (file: string): Promise<void> => {
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, 'fixture')
}
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'claude-remove-')))
  base = join(root, 'base')
  account = join(root, 'account')
  await mkdir(account)
  await shareHistory(account, base)
  homes = [
    { dir: base, historyBase: base, account: false },
    { dir: account, historyBase: base, account: true }
  ]
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})
it("removes only this session's transcript copies, its folder, file history, session env, todos, task list, debug log and telemetry", async () => {
  const names = [
    `projects/a/${id}.jsonl`,
    `projects/b/${id}.jsonl`,
    `projects/a/${id}/subagents/a.jsonl`,
    `file-history/${id}/a`,
    `session-env/${id}/a`,
    `todos/${id}-agent-a.json`,
    `tasks/${id}/a`,
    `debug/${id}.txt`,
    `telemetry/1p_failed_events.${id}.abc.json`
  ]
  for (const name of names) await put(join(base, name))
  const kept = [
    `projects/a/${other}.jsonl`,
    'projects/a/memory/notes.txt',
    'notes.txt',
    `telemetry/1p_failed_events.${other}.abc.json`
  ]
  for (const name of kept) await put(join(base, name))
  const deleted = vi.fn()
  await removeClaudeLog(homes, id, { deleted })
  expect(deleted).toHaveBeenCalled()
  expect(await claudeLogPaths(homes, id)).toEqual([])
  for (const name of kept) expect((await lstat(join(base, name))).isFile()).toBe(true)
})
it("reaches the base through the account folder's links and takes each root once", async () => {
  const file = join(base, `projects/a/${id}.jsonl`)
  await put(file)
  expect(await claudeLogPaths([...homes, ...homes], id)).toEqual([file])
  expect(await claudeLogPaths([homes[1]], id)).toEqual([file])
})
it('a session that switched accounts is removed from both account folders', async () => {
  const second = join(root, 'second')
  await mkdir(second)
  await shareHistory(second, base)
  homes.push({ dir: second, historyBase: base, account: true })
  for (const home of [account, second]) {
    await put(join(home, `debug/${id}.txt`))
    await put(join(home, `telemetry/1p_failed_events.${id}.x.json`))
  }
  await removeClaudeLog(homes, id, {})
  expect(await claudeLogPaths(homes, id)).toEqual([])
})
it("removes this session's history-merge conflict copies, numbered ones too, and keeps another session's", async () => {
  for (const current of [id, other]) {
    await put(join(base, `projects/a/${current}.jsonl`))
    await put(join(base, `file-history/${current}/a`))
  }
  for (let n = 0; n < 2; n++) {
    for (const folder of ['projects', 'file-history']) await rm(join(account, folder))
    for (const current of [id, other]) {
      await put(join(account, `projects/a/${current}.jsonl`))
      await put(join(account, `file-history/${current}/a`))
    }
    await shareHistory(account, base)
  }
  expect((await readdir(join(account, 'projects.moly-merge-pending/a'))).length).toBe(4)
  await removeClaudeLog(homes, id, {})
  expect(await claudeLogPaths(homes, id)).toEqual([])
  expect((await readdir(join(account, 'projects.moly-merge-pending/a'))).length).toBe(2)
})
it('stops at an account history link that points outside the base and deletes nothing', async () => {
  const file = join(base, `projects/a/${id}.jsonl`)
  await put(file)
  const foreign = join(account, 'tasks')
  await rm(foreign)
  await symlink(root, foreign)
  const deleted = vi.fn()
  await expect(removeClaudeLog(homes, id, { deleted })).rejects.toThrow(foreign)
  expect(deleted).not.toHaveBeenCalled()
  expect(await lstat(file)).toBeDefined()
})
it('follows no link below a root', async () => {
  const outside = join(root, 'outside')
  await put(join(outside, `${id}.jsonl`))
  await symlink(outside, join(base, 'projects/evil'))
  await symlink(outside, join(base, `file-history/${id}`))
  await removeClaudeLog(homes, id, {})
  expect(await lstat(join(outside, `${id}.jsonl`))).toBeDefined()
  expect((await lstat(join(base, 'projects/evil'))).isSymbolicLink()).toBe(true)
  await expect(lstat(join(base, `file-history/${id}`))).rejects.toMatchObject({ code: 'ENOENT' })
})
it('a project folder another removal deletes mid-scan is not an error', async () => {
  await put(join(base, 'projects', 'a', `${id}.jsonl`))
  await put(join(base, 'projects', 'b', `${other}.jsonl`))
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(readdir).mockImplementation((async (...args: Parameters<typeof readdir>) => {
    const path = String(args[0])
    if (path === join(base, 'projects', 'b')) {
      vi.mocked(readdir).mockImplementation(actual.readdir)
      await rm(path, { recursive: true })
    }
    return Reflect.apply(actual.readdir, undefined, args)
  }) as typeof readdir)
  try {
    await expect(claudeLogPaths(homes, id)).resolves.toEqual([
      join(base, 'projects', 'a', `${id}.jsonl`)
    ])
  } finally {
    vi.mocked(readdir).mockImplementation(actual.readdir)
  }
})

it('missing files and folders count as removed', async () => {
  await removeClaudeLog(homes, id, {})
  expect(await claudeLogPaths(homes, id)).toEqual([])
})
it('a failed delete names its path and code', async () => {
  const file = join(base, `projects/a/${id}.jsonl`)
  await put(file)
  const deleted = vi.fn()
  await expect(
    removeClaudeLog(homes, id, {
      deleted,
      remove: async () => {
        throw Object.assign(new Error(), { code: 'EACCES' })
      }
    })
  ).rejects.toThrow(`${file} (EACCES)`)
  expect(deleted).not.toHaveBeenCalled()
})
it('a folder removal cannot read stops as a removal the author can run again', async () => {
  const folder = join(base, 'projects/a')
  await put(join(folder, `${id}.jsonl`))
  await chmod(folder, 0o000)
  try {
    await expect(removeClaudeLog(homes, id, {})).rejects.toThrow(
      t('errors.remove.deleteFailed', { path: folder, code: 'EACCES' })
    )
  } finally {
    await chmod(folder, 0o700)
  }
})
it('a failed recursive delete reports a possible partial deletion', async () => {
  await put(join(base, `file-history/${id}/a`))
  const deleted = vi.fn()
  await expect(
    removeClaudeLog(homes, id, {
      deleted,
      remove: async () => {
        throw Object.assign(new Error(), { code: 'EACCES' })
      }
    })
  ).rejects.toThrow('EACCES')
  expect(deleted).toHaveBeenCalled()
})
it('a path written again during removal fails with rewritten', async () => {
  const file = join(base, `projects/a/${id}.jsonl`)
  await put(file)
  await expect(
    removeClaudeLog(homes, id, {
      remove: async (path) => {
        await rm(path)
        await put(path)
      }
    })
  ).rejects.toThrow('written again')
})
it('waits for a history merge into the same base', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const merging = withSharedHistory(base, async () => {
    entered.resolve()
    await release.promise
    await put(join(base, `projects/a/${id}.jsonl`))
  })
  await entered.promise
  let finished = false
  const removing = removeClaudeLog(homes, id, {}).then(() => {
    finished = true
  })
  await Promise.resolve()
  expect(finished).toBe(false)
  release.resolve()
  await merging
  await removing
  expect(await claudeLogPaths(homes, id)).toEqual([])
})
it('an aborted signal stops between deletes', async () => {
  await put(join(base, `projects/a/${id}.jsonl`))
  await put(join(base, `projects/b/${id}.jsonl`))
  const controller = new AbortController()
  const deleted = vi.fn()
  await expect(
    removeClaudeLog(homes, id, {
      signal: controller.signal,
      deleted,
      remove: async (path) => {
        await rm(path)
        controller.abort(new Error('quit'))
      }
    })
  ).rejects.toThrow('quit')
  expect(deleted).toHaveBeenCalledTimes(1)
  expect(await claudeLogPaths(homes, id)).toHaveLength(1)
})
it("listClaudeAccountDirs lists known accounts and removed accounts' folders, real folders only", async () => {
  const accounts = join(root, 'accounts')
  await mkdir(join(accounts, 'claude/removed'), { recursive: true })
  await symlink(account, join(accounts, 'claude/link'))
  const state = defaultState()
  state.aiAccounts.push({
    id: 'known',
    vendor: 'claude',
    configDir: account,
    label: '',
    email: null,
    createdAt: ''
  })
  expect(await listClaudeAccountDirs(state, accounts)).toEqual([
    account,
    join(accounts, 'claude/removed')
  ])
})
