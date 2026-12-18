import { addProject, createSpace } from '../../src/main/spaces'
import { sidebarItems } from '../../src/shared/sidebar-order'
import { sessionOf, taskOf } from '../fixtures/session'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { mkdir, rmdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OpenDialogOptions, OpenDialogReturnValue } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { registerIpc, type IpcDeps } from '../../src/main/ipc'
import { StateStore } from '../../src/main/store'
import { t } from '../../src/renderer/src/strings/t'
import { fixtureGitEnv, runGit } from '../fixtures/git'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  pick: vi.fn<(options: OpenDialogOptions) => Promise<OpenDialogReturnValue>>()
}))
vi.mock('electron', () => ({
  app: {},
  BrowserWindow: {},
  dialog: { showOpenDialog: mocks.pick },
  ipcMain: {
    handle: (name: string, handler: (event: unknown, ...args: unknown[]) => unknown) =>
      mocks.handlers.set(name, handler)
  }
}))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    mkdir: vi.fn(actual.mkdir),
    rmdir: vi.fn(actual.rmdir),
    stat: vi.fn(actual.stat)
  }
})

const dirs: string[] = []
const stores: StateStore[] = []
afterEach(async () => {
  for (const store of stores.splice(0)) await store.flush().catch(() => undefined)
  dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true }))
  dirs.length = 0
  vi.clearAllMocks()
})
function setup(): {
  dir: string
  folder: string
  env: NodeJS.ProcessEnv
  store: StateStore
  call: (method: string, ...args: unknown[]) => Promise<unknown>
  spaceId: string
} {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'project-ipc-')))
  dirs.push(dir)
  const folder = join(dir, 'plain')
  mkdirSync(folder)
  const env = fixtureGitEnv(dir)
  const store = new StateStore(join(dir, 'state.json'))
  stores.push(store)
  const frame = {}
  registerIpc({
    skills: { api: {} },
    store,
    manager: { refreshIdentities: () => undefined },
    shellEnv: async () => env,
    window: { isDestroyed: () => false, webContents: { id: 1, mainFrame: frame } }
  } as unknown as IpcDeps)
  mocks.pick.mockResolvedValue({ canceled: false, filePaths: [folder] })
  const call = async (method: string, ...args: unknown[]): Promise<unknown> => {
    const handler = mocks.handlers.get(`moly:${method}`)
    if (!handler) throw new Error(`Missing handler: ${method}`)
    return handler({ sender: { id: 1, mainFrame: frame }, senderFrame: frame }, ...args)
  }
  return { dir, folder, env, store, call, spaceId: store.get().spaces[0].id }
}
// Signing with a gpg program that does not exist makes every commit fail.
function failCommits(env: NodeJS.ProcessEnv, dir: string): void {
  const config = join(dir, 'failing-gitconfig')
  const gpg = join(dir, 'missing-gpg').replaceAll('\\', '/')
  writeFileSync(config, `[commit]\n gpgSign = true\n[gpg]\n program = ${gpg}\n`)
  env.GIT_CONFIG_GLOBAL = config
}
it('picks a plain folder without changing it', async () => {
  const { call, folder } = setup()
  expect(await call('pickRepo')).toEqual({ repoPath: folder, isRepository: false })
  expect(mocks.pick.mock.calls[0][0].properties).toContain('createDirectory')
  expect(existsSync(join(folder, '.git'))).toBe(false)
})
it.each(['folder', 'parent'])(
  'explains an unreadable project %s without storing a project',
  async (denied) => {
    const { call, folder, dir, spaceId, store } = setup()
    const deniedPath = denied === 'folder' ? folder : dir
    chmodSync(deniedPath, 0o000)
    try {
      await expect(call('addProject', { repoPath: folder, spaceId })).rejects.toThrow(
        `Cannot read project folder: ${folder}. Choose a readable folder or change its permissions.`
      )
      expect(store.get().projects).toEqual([])
    } finally {
      chmodSync(deniedPath, 0o700)
    }
    expect(existsSync(join(folder, '.git'))).toBe(false)
  }
)
it('resolves a nested folder to its existing repository root', async () => {
  const { call, folder, env } = setup()
  await runGit(env, folder, 'init')
  const nested = join(folder, 'nested')
  mkdirSync(nested)
  mocks.pick.mockResolvedValue({ canceled: false, filePaths: [nested] })
  expect(await call('pickRepo')).toEqual({ repoPath: folder, isRepository: true })
})
it('creates one empty commit with the chosen space identity, leaving files untracked', async () => {
  const { call, folder, env, store, spaceId } = setup()
  store.update((state) => {
    state.spaces[0].identity.commitName = 'Space Author'
    state.spaces[0].identity.commitEmail = 'space@users.noreply.github.com'
  })
  writeFileSync(join(folder, 'private.txt'), 'keep untracked')
  await call('addProject', { repoPath: folder, spaceId })
  expect(store.get().projects).toHaveLength(1)
  expect(await runGit(env, folder, 'rev-list', '--count', 'HEAD')).toBe('1')
  expect(await runGit(env, folder, 'show', '-s', '--format=%an <%ae>|%cn <%ce>')).toBe(
    'Space Author <space@users.noreply.github.com>|Space Author <space@users.noreply.github.com>'
  )
  expect(await runGit(env, folder, 'ls-tree', 'HEAD')).toBe('')
  expect(await runGit(env, folder, 'config', '--local', '--list')).not.toMatch(
    /user\.|author\.|committer\./
  )
  await call('addProject', { repoPath: folder, spaceId })
  expect(await runGit(env, folder, 'rev-list', '--count', 'HEAD')).toBe('1')
  expect(store.get().projects).toHaveLength(1)
})
it('signs the first commit as Moly when neither the space nor Git names an author', async () => {
  const { call, folder, env, spaceId } = setup()
  expect(await call('gitCommitAuthor')).toEqual({ name: null, email: null })
  await call('addProject', { repoPath: folder, spaceId })
  expect(await runGit(env, folder, 'show', '-s', '--format=%an <%ae>|%cn <%ce>')).toBe(
    'Moly <moly@localhost>|Moly <moly@localhost>'
  )
})
it('fills in only the part of the author the space leaves out', async () => {
  const { call, folder, env, store, spaceId } = setup()
  store.update((state) => {
    state.spaces[0].identity.commitName = 'Space Author'
  })
  await call('addProject', { repoPath: folder, spaceId })
  expect(await runGit(env, folder, 'show', '-s', '--format=%an <%ae>')).toBe(
    'Space Author <moly@localhost>'
  )
})
it('removes only the new .git on commit failure', async () => {
  const { call, dir, folder, env, store, spaceId } = setup()
  failCommits(env, dir)
  writeFileSync(join(folder, 'keep.txt'), 'keep')
  await expect(call('addProject', { repoPath: folder, spaceId })).rejects.toThrow(
    t('errors.gitFailed')
  )
  expect(existsSync(join(folder, '.git'))).toBe(false)
  expect(existsSync(join(folder, 'keep.txt'))).toBe(true)
  expect(store.get().projects).toEqual([])
})
it('uses configured Git identity when the space inherits it', async () => {
  const { call, folder, env, spaceId, dir } = setup()
  const config = join(dir, 'gitconfig')
  writeFileSync(config, '[user]\n name = Config Author\n email = config@users.noreply.github.com\n')
  env.GIT_CONFIG_GLOBAL = config
  expect(await call('gitCommitAuthor')).toEqual({
    name: 'Config Author',
    email: 'config@users.noreply.github.com'
  })
  await call('addProject', { repoPath: folder, spaceId })
  expect(await runGit(env, folder, 'show', '-s', '--format=%an <%ae>')).toBe(
    'Config Author <config@users.noreply.github.com>'
  )
})
it('leaves an existing unborn repository intact when adding it', async () => {
  const { call, folder, env, spaceId } = setup()
  await runGit(env, folder, 'init')
  await call('addProject', { repoPath: folder, spaceId })
  expect(existsSync(join(folder, '.git'))).toBe(true)
  expect(await runGit(env, folder, 'rev-parse', '--is-inside-work-tree')).toBe('true')
  await expect(runGit(env, folder, 'rev-parse', '--verify', 'HEAD')).rejects.toThrow()
})
it('does not treat a missing folder or unavailable Git as a plain folder', async () => {
  const { call, folder, env } = setup()
  rmSync(folder, { recursive: true })
  await expect(call('pickRepo')).rejects.toThrow(`Project folder is missing: ${folder}`)
  mkdirSync(folder)
  env.PATH = '/nonexistent'
  await expect(call('pickRepo')).rejects.toThrow('Git operation failed')
  expect(existsSync(join(folder, '.git'))).toBe(false)
})

it('preserves a leftover .git directory and stores no project', async () => {
  const { call, folder, store, spaceId } = setup()
  const metadata = join(folder, '.git')
  mkdirSync(metadata)
  await expect(call('addProject', { repoPath: folder, spaceId })).rejects.toThrow(
    t('errors.projectGitLeftover', { path: metadata })
  )
  expect(existsSync(metadata)).toBe(true)
  expect(store.get().projects).toEqual([])
})
it('preserves hook failure details and removes the new .git', async () => {
  const { call, folder, env, spaceId, dir } = setup()
  const hooks = join(dir, 'hooks')
  mkdirSync(hooks)
  writeFileSync(join(hooks, 'pre-commit'), '#!/bin/sh\necho "hook says no" >&2\nexit 1\n', {
    mode: 0o755
  })
  env.GIT_CONFIG_GLOBAL = join(dir, 'gitconfig')
  writeFileSync(
    env.GIT_CONFIG_GLOBAL,
    `[user]\n name = Author\n email = author@users.noreply.github.com\n[core]\n hooksPath = ${hooks}\n`
  )
  const result = call('addProject', { repoPath: folder, spaceId })
  await expect(result).rejects.toThrow(t('errors.gitFailed'))
  await expect(result).rejects.toThrow('hook says no')
  expect(existsSync(join(folder, '.git'))).toBe(false)
})
it('canonicalizes a plain folder through a symlink before storing it', async () => {
  const { call, folder, store, spaceId, dir } = setup()
  store.update((state) => {
    state.spaces[0].identity.commitName = 'Space Author'
    state.spaces[0].identity.commitEmail = 'space@users.noreply.github.com'
  })
  const alias = join(dir, 'alias')
  symlinkSync(dir, alias)
  const linked = join(alias, 'plain')
  mocks.pick.mockResolvedValue({ canceled: false, filePaths: [linked] })
  expect(await call('pickRepo')).toEqual({ repoPath: folder, isRepository: false })
  await call('addProject', { repoPath: linked, spaceId })
  await call('addProject', { repoPath: folder, spaceId })
  expect(store.get().projects).toHaveLength(1)
  expect(store.get().projects[0].repoPath).toBe(folder)
  expect(await call('pickRepo')).toEqual({ repoPath: folder, isRepository: true })
})

it.each(['EACCES', 'EPERM', 'EROFS'])(
  'explains an unwritable project folder (%s)',
  async (code) => {
    const { call, folder, spaceId, store } = setup()
    vi.mocked(mkdir).mockRejectedValueOnce(Object.assign(new Error('raw mkdir failure'), { code }))
    await expect(call('addProject', { repoPath: folder, spaceId })).rejects.toThrow(
      `Cannot write to project folder: ${folder}. Choose a writable folder or change its permissions.`
    )
    expect(store.get().projects).toEqual([])
  }
)

it('reorders through IPC, broadcasts and retains all four orders on restart', async () => {
  const { store, call, dir, spaceId } = setup()
  store.update((state) => {
    createSpace(state, 'Other')
    const project = addProject(state, '/first', spaceId)
    addProject(state, '/second', spaceId)
    state.tasks = ['a', 'b'].map((id) => taskOf(id, { projectId: project.id }))
    state.sessions = ['x', 'y'].map((id) => sessionOf(id, { taskId: 'a' }))
  })
  const changed = vi.fn()
  store.onChange(changed)
  const before = store.get()
  for (const kind of ['spaces', 'projects', 'tasks', 'sessions'] as const) {
    const [first, second] = before[kind]
    await call('reorderSidebar', kind, second.id, first.id, 'before')
  }
  expect(changed).toHaveBeenCalledTimes(4)
  const saved = store.get()
  expect(store.get()).toEqual(saved)
  await store.flush()
  const reopened = new StateStore(join(dir, 'state.json'))
  stores.push(reopened)
  for (const kind of ['spaces', 'projects', 'tasks', 'sessions'] as const) {
    expect(sidebarItems(reopened.get()[kind]).map((item) => item.id)).toEqual(
      before[kind].map((item) => item.id).reverse()
    )
  }
})

it('defaults creation to home, then the parent of the most recently added project', async () => {
  const { call, store, spaceId, dir } = setup()
  mkdirSync(join(dir, 'other'))
  const first = (await call('projectLocation')) as { parentPath: string; homePath: string }
  expect(first.parentPath).toBe(first.homePath)
  store.update((state) => {
    addProject(state, join(dir, 'one'), spaceId)
    addProject(state, join(dir, 'other', 'two'), spaceId)
  })
  expect(await call('projectLocation')).toEqual({ ...first, parentPath: join(dir, 'other') })
  expect(await call('pickProjectParent', dir)).toBe(join(dir, 'plain'))
  expect(mocks.pick.mock.calls[0][0].defaultPath).toBe(dir)
  mocks.pick.mockResolvedValueOnce({ canceled: true, filePaths: [] })
  expect(await call('pickProjectParent', dir)).toBeNull()
})

it('creates a new folder and repository with one commit in the chosen space, even inside another repo', async () => {
  const { call, store, spaceId, dir, env } = setup()
  store.update((state) => {
    state.spaces[0].identity.commitName = 'Author'
    state.spaces[0].identity.commitEmail = 'author@users.noreply.github.com'
  })
  await runGit(env, dir, 'init')
  await call('createProject', { parentPath: dir, name: 'my-app', spaceId })
  const path = join(dir, 'my-app')
  expect(store.get().projects[0]).toMatchObject({ repoPath: path, name: 'my-app', spaceId })
  expect(await runGit(env, path, 'rev-list', '--count', 'HEAD')).toBe('1')
  expect(await runGit(env, path, 'rev-parse', '--show-toplevel')).toBe(path)
})

it.each([
  '../escape',
  'a/b',
  'a\\b',
  '.',
  'bad:name',
  'a\u202Eb',
  'a\u200Bb',
  'a\0b',
  ' trailing ',
  'a'.repeat(256)
])('rejects invalid folder name %j before creating anything', async (name) => {
  const { call, dir, store, spaceId } = setup()
  expect(await call('checkProjectFolder', dir, name)).toBeTruthy()
  await expect(call('createProject', { parentPath: dir, name, spaceId })).rejects.toThrow()
  expect(store.get().projects).toEqual([])
})

it('rejects existing paths and rolls back a new empty folder on commit failure', async () => {
  const { call, dir, folder, env, spaceId, store } = setup()
  expect(await call('checkProjectFolder', dir, 'plain')).toBe(t('project.folderExists'))
  await expect(call('createProject', { parentPath: dir, name: 'plain', spaceId })).rejects.toThrow(
    t('project.folderExists')
  )
  expect(existsSync(folder)).toBe(true)
  failCommits(env, dir)
  await expect(call('createProject', { parentPath: dir, name: 'new', spaceId })).rejects.toThrow(
    t('errors.gitFailed')
  )
  expect(existsSync(join(dir, 'new'))).toBe(false)
  expect(store.get().projects).toEqual([])
})

it('handles a folder appearing after validation without touching it', async () => {
  const { call, dir, spaceId, store } = setup()
  expect(await call('checkProjectFolder', dir, 'raced')).toBeNull()
  vi.mocked(mkdir).mockRejectedValueOnce(Object.assign(new Error('exists'), { code: 'EEXIST' }))
  await expect(call('createProject', { parentPath: dir, name: 'raced', spaceId })).rejects.toThrow(
    t('project.folderExists')
  )
  expect(store.get().projects).toEqual([])
})

it('falls back to home when the latest project parent is gone', async () => {
  const { call, store, spaceId, dir } = setup()
  const home = await call('projectLocation')
  store.update((state) => addProject(state, join(dir, 'gone', 'project'), spaceId))
  expect(await call('projectLocation')).toEqual(home)
})

it('preserves the commit error with the rollback failure as cause', async () => {
  const { call, dir, env, store, spaceId } = setup()
  failCommits(env, dir)
  const rollback = new Error('rmdir failed')
  vi.mocked(rmdir).mockRejectedValueOnce(rollback)
  const result = call('createProject', { parentPath: dir, name: 'new', spaceId })
  await expect(result).rejects.toThrow(t('errors.gitFailed'))
  await expect(result).rejects.toBeInstanceOf(AggregateError)
  await expect(result).rejects.toHaveProperty('errors', [
    expect.objectContaining({ message: expect.stringContaining(t('errors.gitFailed')) }),
    rollback
  ])
  expect(store.get().projects).toEqual([])
})

it('signs with a name typed at creation and saves it to the space', async () => {
  const { call, dir, env, store, spaceId } = setup()
  await call('createProject', {
    parentPath: dir,
    name: 'new',
    spaceId,
    commitName: 'Typed Author',
    commitEmail: 'typed@users.noreply.github.com'
  })
  expect(await runGit(env, join(dir, 'new'), 'show', '-s', '--format=%an <%ae>')).toBe(
    'Typed Author <typed@users.noreply.github.com>'
  )
  const { commitName, commitEmail } = store.get().spaces[0].identity
  expect([commitName, commitEmail]).toEqual(['Typed Author', 'typed@users.noreply.github.com'])
})

it('refuses a malformed typed email before creating anything', async () => {
  const { call, dir, store, spaceId } = setup()
  await expect(
    call('createProject', { parentPath: dir, name: 'new', spaceId, commitEmail: 'not an email' })
  ).rejects.toThrow(t('errors.identity.commitEmailInvalid'))
  expect(existsSync(join(dir, 'new'))).toBe(false)
  expect(store.get().spaces[0].identity.commitEmail).toBeNull()
})

it('canonicalizes the creation parent and explains invalid parents', async () => {
  const { call, dir, store, spaceId } = setup()
  store.update((state) => {
    state.spaces[0].identity.commitName = 'Author'
    state.spaces[0].identity.commitEmail = 'author@users.noreply.github.com'
  })
  symlinkSync(dir, join(dir, 'alias'))
  await call('createProject', { parentPath: join(dir, 'alias'), name: 'new', spaceId })
  expect(store.get().projects[0].repoPath).toBe(join(dir, 'new'))
  writeFileSync(join(dir, 'file'), '')
  for (const parent of ['missing', 'file'])
    await expect(call('checkProjectFolder', join(dir, parent), 'new')).rejects.toThrow(
      t('project.folderCheckFailed')
    )
})

it.each(['EACCES', 'EPERM', 'EIO'])(
  'falls back to home when the last parent returns %s',
  async (code) => {
    const { call, store, spaceId, dir } = setup()
    const home = await call('projectLocation')
    store.update((state) => addProject(state, join(dir, 'offline', 'project'), spaceId))
    vi.mocked(stat).mockRejectedValueOnce(Object.assign(new Error('unavailable'), { code }))
    expect(await call('projectLocation')).toEqual(home)
  }
)
