import { mkdir, readFile, writeFile, rm, symlink, chmod, stat, readlink } from 'node:fs/promises'
import * as fs from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fileFailed } from '../../src/main/errno'
import { readSkillActivity } from '../../src/main/skills/activity'
import { checkBackupPath } from '../../src/main/skills/backup-names'
import { checkVersionEntries, libraryBackup } from '../../src/main/skills/backup'
import { runGit, type GitSkillRunner } from '../../src/main/skills/sources/git'
import { readLibraryIndex, writeLibraryIndex } from '../../src/main/skills/library-index'
import { placeSkill } from '../../src/main/skills/placement'
import { addSkills as importSkills } from '../../src/main/skills/import-skills'
import { hashSkillFolder } from '../../src/main/skills/content-hash'
import { SHELL_TEST_TIMEOUT_MS } from '../fixtures/timeouts.mts'
import { BACKUP_URL as url, backupRemote, tempRoot, writeSkill } from '../fixtures/skills'
import { onMac } from '../fixtures/platform'
import { linkFolder } from '../fixtures/fs'

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return { ...fs, rename: vi.fn(fs.rename) }
})

let root: string
let library: string
let remote: string
let targets: string[]
let env: NodeJS.ProcessEnv
let calls: string[][]
let backup: ReturnType<typeof libraryBackup>
let remoteGit: GitSkillRunner

async function addSkills(names: string[]): Promise<Awaited<ReturnType<typeof readLibraryIndex>>> {
  const index = await readLibraryIndex(library)
  for (const name of names) {
    await mkdir(join(library, name))
    await writeFile(join(library, name, 'SKILL.md'), 'original')
    index.skills[name] = { ...index.skills.alpha }
  }
  await writeLibraryIndex(library, index)
  return index
}

beforeEach(async () => {
  root = tempRoot('skills-backup')
  library = join(root, 'library')
  targets = [join(root, 'claude/skills'), join(root, 'codex/skills')]
  ;({ remote, env, remoteGit } = await backupRemote(root))
  await mkdir(join(library, 'alpha'), { recursive: true })
  await writeFile(join(library, 'alpha/SKILL.md'), 'original')
  await writeLibraryIndex(library, {
    version: 1,
    updateMode: 'off',
    presets: [{ id: 'a', name: 'Review', skills: ['alpha'] }],
    skills: {
      alpha: {
        source: { kind: 'folder', path: '/source' },
        tags: ['review'],
        hash: await hashSkillFolder(join(library, 'alpha')),
        addedAt: '2026-11-14',
        placements: targets
      }
    }
  })
  await writeFile(join(library, '.activity.jsonl'), 'private activity')
  await writeFile(join(library, 'unrelated'), 'private file')
  calls = []
  const run: GitSkillRunner = (args, options) => {
    calls.push(args)
    return remoteGit(args, options)
  }
  backup = libraryBackup(
    library,
    async () => env,
    () => targets,
    run
  )
})
afterEach(async () => {
  vi.mocked(fs.rename).mockReset()
})

// Backs up and restores with real git: about 5 s alone, past the usual limit under the full suite.
const SLOW = { timeout: 2 * SHELL_TEST_TIMEOUT_MS }

it('starts disabled, initializes the library, pushes only portable content and lists version metadata', async () => {
  expect(await backup.read()).toEqual({
    remote: null,
    lastBackup: null,
    pushError: null,
    excluded: [],
    versions: []
  })
  await backup.configure(url)
  calls.length = 0
  const state = await backup.read()
  expect(calls.filter((args) => args.includes('--list'))).toHaveLength(1)
  expect(calls.some((args) => args.includes('molylab.backup'))).toBe(false)
  expect(state.remote).toBe(url)
  expect(state.lastBackup).not.toBeNull()
  expect(state.versions[0]).toMatchObject({ count: 1, reason: 'Backup enabled' })
  expect(Number.isNaN(Date.parse(state.versions[0].time))).toBe(false)
  const git = (args: string[]): Promise<string> =>
    runGit(['--git-dir', remote, ...args], { cwd: root, env, timeout: 3000 })
  expect((await git(['ls-tree', '-r', '--name-only', 'main'])).trim().split('\n')).toEqual([
    '.library.json',
    'alpha/SKILL.md'
  ])
  const index = JSON.parse(await git(['show', 'main:.library.json']))
  expect(index.skills.alpha).toMatchObject({
    tags: ['review'],
    source: { kind: 'folder', path: '/source' }
  })
  expect(index.presets).toHaveLength(1)
  expect(index.skills.alpha.placements).toBeUndefined()
  expect(index.updateMode).toBeUndefined()
  expect((await readLibraryIndex(library)).skills.alpha.placements).toEqual(targets)
})

it('reads the same snapshot when git answers in CRLF', async () => {
  await backup.configure(url)
  await backup.record('Library changed')
  const crlf: GitSkillRunner = async (args, options) =>
    (await remoteGit(args, options)).replaceAll('\n', '\r\n')
  const crlfBackup = libraryBackup(
    library,
    async () => env,
    () => targets,
    crlf
  )
  expect(await crlfBackup.read()).toEqual(await backup.read())
})

it('returns an empty snapshot without reading the library index while backup is disabled', async () => {
  await writeFile(join(library, '.library.json'), 'invalid index')
  expect(await backup.read()).toEqual({
    remote: null,
    lastBackup: null,
    pushError: null,
    excluded: [],
    versions: []
  })
})

it('records changes once, records explicit backups even without changes, and never merges or signs in', async () => {
  await backup.configure(url)
  await backup.record('Library changed')
  expect((await backup.read()).versions).toHaveLength(1)
  const index = await readLibraryIndex(library)
  index.skills.alpha.tags.push('new')
  await writeLibraryIndex(library, index)
  await backup.record('Tags changed')
  await backup.now()
  expect((await backup.read()).versions.map((v) => v.reason)).toEqual([
    'Manual backup',
    'Tags changed',
    'Backup enabled'
  ])
  expect(
    calls.filter((args) => args.includes('push')).every((args) => !args.includes('--force'))
  ).toBe(true)
  expect(calls.some((args) => args.some((arg) => ['merge', 'pull', 'auth'].includes(arg)))).toBe(
    false
  )
})

it('saves the current library before restore, preserves local state and refreshes only unedited copies', async () => {
  await backup.configure(url)
  const original = (await backup.read()).versions[0].id
  await writeFile(join(library, 'alpha/SKILL.md'), 'new version')
  const index = await readLibraryIndex(library)
  index.skills.alpha.hash = await hashSkillFolder(join(library, 'alpha'))
  index.skills.alpha.tags = ['new']
  index.presets = []
  await writeLibraryIndex(library, index)
  for (const target of targets) {
    await placeSkill(library, 'alpha', target)
    await mkdir(join(target, 'group'), { recursive: true })
    await placeSkill(library, 'alpha', target, { destination: join(target, 'group/custom') })
  }
  await writeFile(join(targets[1], 'alpha/SKILL.md'), 'my edit')
  const result = await backup.restore(original)
  expect(result.updated).toBe(3)
  expect(result.edited).toEqual([join(targets[1], 'alpha')])
  expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toBe('original')
  expect(await readFile(join(targets[0], 'alpha/SKILL.md'), 'utf8')).toBe('original')
  expect(await readFile(join(targets[1], 'alpha/SKILL.md'), 'utf8')).toBe('my edit')
  for (const target of targets)
    expect(await readFile(join(target, 'group/custom/SKILL.md'), 'utf8')).toBe('original')
  expect(await readFile(join(library, '.activity.jsonl'), 'utf8')).toContain('private activity\n')
  expect(await readFile(join(library, 'unrelated'), 'utf8')).toBe('private file')
  const restored = await readLibraryIndex(library)
  expect(restored.skills.alpha.placements).toEqual(targets)
  expect(restored.updateMode).toBe('off')
  expect(restored.skills.alpha.tags).toEqual(['review'])
  expect(restored.presets).toHaveLength(1)
  expect((await backup.read()).versions.map((v) => v.reason)).toEqual([
    'Restored library',
    'Before restore',
    'Backup enabled'
  ])
  await backup.restore((await backup.read()).versions[1].id)
  expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toBe('new version')
})

it('rejects invalid remotes and version ids before changing anything', async () => {
  for (const input of [
    '-bad',
    '/tmp/remote',
    'https://token@example.com/repo',
    'git@example.com:x\n',
    'git@example.com:x?token=secret'
  ])
    await expect(backup.configure(input)).rejects.toThrow()
  await backup.configure(url)
  for (const id of ['HEAD', '../escape', '0'.repeat(40)])
    await expect(backup.restore(id)).rejects.toThrow()
  expect((await backup.read()).versions).toHaveLength(1)
})

it.runIf(onMac)(
  'refuses linked library content rather than backing up data outside the library',
  async () => {
    await writeFile(join(root, 'secret'), 'secret')
    await symlink(join(root, 'secret'), join(library, 'alpha/link'))
    await expect(backup.configure(url)).rejects.toThrow()
    expect(await readFile(join(root, 'secret'), 'utf8')).toBe('secret')
  }
)

it('retains local history and reports a failed push without exposing the remote error', async () => {
  await backup.configure(url)
  await rm(remote, { recursive: true, force: true })
  await expect(backup.now()).rejects.toThrow('saved locally')
  expect((await backup.read()).pushError).toBeNull()
  expect((await backup.read()).versions).toHaveLength(2)
})

it('restores binary files and executable permissions exactly', async () => {
  const binary = Buffer.from([0, 255, 10, 13, 128])
  await writeFile(join(library, 'alpha/data.bin'), binary)
  await writeFile(join(library, 'alpha/run.sh'), '#!/bin/sh\n')
  await chmod(join(library, 'alpha/run.sh'), 0o755)
  await backup.configure(url)
  const id = (await backup.read()).versions[0].id
  await writeFile(join(library, 'alpha/data.bin'), 'changed')
  await backup.restore(id)
  expect(await readFile(join(library, 'alpha/data.bin'))).toEqual(binary)
  expect((await stat(join(library, 'alpha/run.sh'))).mode & 0o100).toBe(0o100)
})

it('loads backup history on another machine without merging and restores with placements off', async () => {
  await backup.configure(url)
  const id = (await backup.read()).versions[0].id
  const second = join(root, 'second-library')
  const fresh = libraryBackup(
    second,
    async () => env,
    () => [],
    remoteGit
  )
  await fresh.configure(url)
  expect((await fresh.read()).versions).toHaveLength(2)
  await fresh.restore(id)
  const index = await readLibraryIndex(second)
  expect(index.skills.alpha.placements).toEqual([])
  expect(index.skills.alpha.tags).toEqual(['review'])
  expect(await readFile(join(second, 'alpha/SKILL.md'), 'utf8')).toBe('original')
})

it('refuses a linked library root and an existing unrelated git repository', async () => {
  const alias = join(root, 'alias')
  await linkFolder(library, alias)
  await expect(
    libraryBackup(
      alias,
      async () => env,
      () => [],
      remoteGit
    ).configure(url)
  ).rejects.toThrow()
  await runGit(['init', library], { cwd: root, env, timeout: 3000 })
  await expect(backup.configure(url)).rejects.toThrow('not managed')
})

it('restores deletions without turning skills on and trashes every removed copy, including edits', async () => {
  await backup.configure(url)
  const original = (await backup.read()).versions[0].id
  await mkdir(join(library, 'beta'))
  await writeFile(join(library, 'beta/SKILL.md'), 'beta')
  const index = await readLibraryIndex(library)
  index.skills.beta = { ...index.skills.alpha, hash: await hashSkillFolder(join(library, 'beta')) }
  await writeLibraryIndex(library, index)
  for (const target of targets) {
    await placeSkill(library, 'beta', target)
    await mkdir(join(target, 'group'), { recursive: true })
    await placeSkill(library, 'beta', target, { destination: join(target, 'group/custom') })
  }
  await writeFile(join(targets[1], 'beta/SKILL.md'), 'edited beta')
  const result = await backup.restore(original)
  expect(result.edited).toEqual([])
  for (const target of targets)
    await expect(stat(join(target, 'group/custom'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readFile(join(library, 'beta/SKILL.md'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readFile(join(targets[0], 'beta/SKILL.md'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
  await expect(readFile(join(targets[0], 'alpha/SKILL.md'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
  await expect(stat(join(targets[1], 'beta'))).rejects.toMatchObject({ code: 'ENOENT' })
  const trash = join(root, 'codex/.molylab-trash')
  const files = await fs.readdir(trash, { recursive: true })
  const saved = await Promise.all(
    files
      .filter((file) => file.endsWith('/SKILL.md'))
      .map((file) => readFile(join(trash, file), 'utf8'))
  )
  expect(saved).toContain('edited beta')
})

it('rejects a history entry with no library index before changing the current library', async () => {
  await backup.configure(url)
  const git = (args: string[]): Promise<string> =>
    runGit(args, {
      cwd: library,
      env: { ...env, GIT_DIR: join(library, '.git'), GIT_INDEX_FILE: join(root, 'empty-index') },
      timeout: 3000
    })
  await git(['read-tree', '--empty'])
  const tree = (await git(['write-tree'])).trim()
  const previous = (await backup.read()).versions[0].id
  const invalid = (
    await git([
      'commit-tree',
      tree,
      '-p',
      previous,
      '-m',
      JSON.stringify({ count: 0, reason: 'Broken version' })
    ])
  ).trim()
  await git(['update-ref', 'refs/heads/main', invalid])
  await expect(backup.restore(invalid)).rejects.toThrow()
  expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toBe('original')
  expect((await backup.read()).versions.map((version) => version.reason)).toEqual([
    'Before restore',
    'Broken version',
    'Backup enabled'
  ])
})

it('refuses an unrelated remote history without replacing any remote content', async () => {
  const git = (args: string[]): Promise<string> =>
    runGit(args, {
      cwd: root,
      env: { ...env, GIT_DIR: remote, GIT_INDEX_FILE: join(root, 'remote-index') },
      timeout: 3000
    })
  await git(['read-tree', '--empty'])
  const tree = (await git(['write-tree'])).trim()
  const original = (await git(['commit-tree', tree, '-m', 'Existing repository'])).trim()
  await git(['update-ref', 'refs/heads/main', original])
  await expect(backup.configure(url)).rejects.toThrow('unrelated history')
  expect(await backup.read()).toMatchObject({
    remote: null,
    lastBackup: null,
    versions: [{ count: 1, reason: 'Backup enabled' }]
  })
  expect((await git(['rev-parse', 'refs/heads/main'])).trim()).toBe(original)
  expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toBe('original')
})

it.runIf(onMac)(
  'backs up and restores links within a skill without following links outside it',
  async () => {
    await symlink('SKILL.md', join(library, 'alpha/reference.md'))
    await backup.configure(url)
    const id = (await backup.read()).versions[0].id
    await rm(join(library, 'alpha/reference.md'))
    await backup.restore(id)
    expect(await readlink(join(library, 'alpha/reference.md'))).toBe('SKILL.md')
    expect(await readFile(join(library, 'alpha/reference.md'), 'utf8')).toBe('original')
  }
)

it('validates version tree paths without performing I/O', () => {
  const entry = (path: string): string => `100644 blob ${'a'.repeat(40)}\t${path}`
  const index = entry('.library.json')
  expect(() => checkVersionEntries([index, entry('alpha/SKILL.md')])).not.toThrow()
  expect(() => checkVersionEntries([index, entry('alpha/\\escape')])).toThrow(
    'has a name library backup does not support'
  )
  for (const path of [
    'alpha/git~1',
    'alpha/GIT~1/config',
    'alpha/.git/config',
    'alpha/.GIT/config'
  ])
    expect(() => checkVersionEntries([index, entry(path)])).toThrow(
      `The path ${path} has a name library backup does not support.`
    )
  expect(() => checkVersionEntries([entry('alpha/SKILL.md')])).toThrow('unavailable')
  for (const path of [
    'alpha',
    '../escape',
    'alpha/../escape',
    'alpha//file',
    'alpha/./file',
    '/alpha/file'
  ])
    expect(() => checkVersionEntries([index, entry(path)])).toThrow('unsupported')
  expect(() => checkVersionEntries([index, `160000 commit ${'a'.repeat(40)}\talpha/sub`])).toThrow(
    'unsupported'
  )
})

it('removes stale restore staging folders before restoring', async () => {
  await backup.configure(url)
  const stale = join(library, '.restore-stale')
  await mkdir(stale)
  await writeFile(join(stale, 'leftover'), 'stale')
  await chmod(stale, 0o555)
  await backup.restore((await backup.read()).versions[0].id)
  await expect(stat(stale)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('removes empty trash slots after rolling back a failed restore', async () => {
  await backup.configure(url)
  const id = (await backup.read()).versions[0].id
  await writeFile(join(library, 'alpha/SKILL.md'), 'working')
  const index = await readLibraryIndex(library)
  const { rename } = await vi.importActual<typeof fs>('node:fs/promises')
  vi.mocked(fs.rename).mockImplementation(async (source, destination) => {
    if (String(source).includes('/.restore-')) throw new Error('Installation failed')
    await rename(source, destination)
  })
  await expect(backup.restore(id)).rejects.toThrow('Installation failed')
  expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toBe('working')
  expect(await readLibraryIndex(library)).toEqual(index)
  expect(await fs.readdir(join(root, '.molylab-trash'))).toEqual([])
})

it('keeps excluded skills and their placed copies out of trash when restoring', async () => {
  await backup.configure(url)
  const id = (await backup.read()).versions[0].id
  await mkdir(join(library, 'beta'))
  await writeFile(join(library, 'beta/SKILL.md'), 'local skill')
  const index = await readLibraryIndex(library)
  index.skills.beta = { ...index.skills.alpha }
  await writeLibraryIndex(library, index)
  for (const target of targets) await placeSkill(library, 'beta', target)
  await writeFile(join(library, 'beta/git~1'), 'unsupported')
  const before = (await readLibraryIndex(library)).skills.beta
  const result = await backup.restore(id)
  expect((await readLibraryIndex(library)).skills.beta).toEqual(before)
  expect(result).toHaveProperty('kept', ['beta'])
  expect((await backup.read()).excluded.map((item) => item.name)).toEqual(['beta'])
  expect(await readFile(join(library, 'beta/SKILL.md'), 'utf8')).toBe('local skill')
  expect(await readFile(join(library, 'beta/git~1'), 'utf8')).toBe('unsupported')
  for (const target of targets)
    expect(await readFile(join(target, 'beta/SKILL.md'), 'utf8')).toBe('local skill')
  const trashed = await fs.readdir(join(root, '.molylab-trash'), { recursive: true })
  expect(trashed.some((path) => path.split('/').includes('beta'))).toBe(false)
  for (const agent of ['claude', 'codex'])
    await expect(stat(join(root, agent, '.molylab-trash'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
})

it('preserves the restore error when rollback also fails', async () => {
  await backup.configure(url)
  const id = (await backup.read()).versions[0].id
  const original = new Error('Installation failed')
  const rollback = new Error('Rollback failed')
  const { rename } = await vi.importActual<typeof fs>('node:fs/promises')
  const renameSpy = vi.mocked(fs.rename).mockImplementation(async (source, destination) => {
    if (String(source).includes('/.restore-')) throw original
    if (String(source).includes('/.molylab-trash/')) throw rollback
    await rename(source, destination)
  })
  await expect(backup.restore(id)).rejects.toMatchObject({
    cause: original,
    message: expect.stringContaining(fileFailed(join(library, 'alpha'), rollback).message)
  })
  expect(renameSpy.mock.calls.some(([source]) => String(source).includes('/.molylab-trash/'))).toBe(
    true
  )
})

it('records the first local version when setup cannot reach the remote and can retry', async () => {
  await rm(remote, { recursive: true, force: true })
  await expect(backup.configure(url)).rejects.toThrow('Backup is not set up')
  expect(await backup.read()).toMatchObject({
    remote: null,
    lastBackup: null,
    versions: [{ count: 1, reason: 'Backup enabled' }]
  })
  await runGit(['init', '--bare', remote], { cwd: root, env, timeout: 3000 })
  await backup.configure(url)
  expect((await backup.read()).remote).toBe(url)
  expect((await backup.read()).lastBackup).not.toBeNull()
})

it('keeps setup disabled when the remote is reachable but rejects the first push', async () => {
  const rejecting: GitSkillRunner = (args, options) =>
    args.includes('push')
      ? Promise.reject(new Error('private remote detail'))
      : remoteGit(args, options)
  const setup = libraryBackup(
    library,
    async () => env,
    () => targets,
    rejecting
  )
  await expect(setup.configure(url)).rejects.toThrow('Backup is not set up')
  expect(await setup.read()).toMatchObject({
    remote: null,
    lastBackup: null,
    versions: [{ count: 1 }]
  })
})

it('does not record automatic changes while setup has failed', async () => {
  await rm(remote, { recursive: true, force: true })
  await expect(backup.configure(url)).rejects.toThrow('Backup is not set up')
  const initial = (await backup.read()).versions
  await writeFile(join(library, 'alpha/SKILL.md'), 'changed while disabled')
  await backup.record('Library changed')
  expect((await backup.read()).versions).toEqual(initial)
})

it('keeps one local version after two failed setup retries', async () => {
  await rm(remote, { recursive: true, force: true })
  await expect(backup.configure(url)).rejects.toThrow('Backup is not set up')
  const initial = (await backup.read()).versions
  for (let retry = 0; retry < 2; retry++) {
    await expect(backup.configure(url)).rejects.toThrow('Backup is not set up')
    expect((await backup.read()).versions).toEqual(initial)
  }
  expect(initial).toHaveLength(1)
})

it('leaves out a .GIT folder inside a skill', async () => {
  await backup.configure(url)
  await mkdir(join(library, 'alpha/.GIT'))
  await backup.record('Library changed')
  expect(await backup.read()).toMatchObject({
    excluded: [{ name: 'alpha', message: expect.stringContaining('alpha/.GIT') }],
    versions: [{ count: 0 }, { count: 1 }]
  })
})

it.each(['ls-remote', 'fetch', 'push'])(
  'discards private git output on a setup %s failure',
  async (command) => {
    const cause = new Error('private remote detail')
    const failing: GitSkillRunner = (args, options) => {
      if (args.includes(command)) return Promise.reject(cause)
      if (command === 'fetch' && args.includes('ls-remote'))
        return Promise.resolve(`${'a'.repeat(40)}\trefs/heads/main`)
      return remoteGit(args, options)
    }
    const setup = libraryBackup(
      library,
      async () => env,
      () => targets,
      failing
    )
    const error = await setup.configure(url).catch((error: unknown) => error)
    expect(error).toMatchObject({ message: expect.stringContaining('Backup is not set up') })
    let current: unknown = error
    while (current instanceof Error) {
      expect(current.message).not.toContain('private remote detail')
      expect(current).not.toBe(cause)
      current = current.cause
    }
    expect(await setup.read()).toMatchObject({
      remote: null,
      pushError: null,
      excluded: [],
      versions: [{ count: 1 }]
    })
  }
)

it('attempts every restore rollback step and reports the original failure and unrestored paths', async () => {
  const index = await addSkills(['beta', 'gamma'])
  await backup.configure(url)
  const version = (await backup.read()).versions[0].id
  for (const name of ['alpha', 'beta', 'gamma'])
    await writeFile(join(library, name, 'SKILL.md'), 'working')
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(fs.rename).mockImplementation(async (from, to) => {
    if (String(from).includes('.restore-') && to === join(library, 'beta'))
      throw new Error('installation failed')
    if (String(from).includes('.molylab-trash') && to === join(library, 'alpha'))
      throw new Error('rollback failed')
    return actual.rename(from, to)
  })
  const error = await backup.restore(version).catch((error: unknown) => error)
  expect(await readFile(join(library, 'beta/SKILL.md'), 'utf8')).toBe('working')
  expect(await readFile(join(library, 'gamma/SKILL.md'), 'utf8')).toBe('working')
  expect(error).toBeInstanceOf(Error)
  expect(String(error)).toContain('installation failed')
  expect(String(error)).toContain(join(library, 'alpha'))
  expect(String(error)).toContain(
    fileFailed(join(library, 'alpha'), new Error('rollback failed')).message
  )
  expect(await readLibraryIndex(library)).toEqual(index)
})

it('keeps a sanitised automatic push error until a successful push', async () => {
  let fail = false
  const run: GitSkillRunner = (args, options) => {
    if (fail && args.includes('push')) return Promise.reject(new Error('credential-fixture'))
    return remoteGit(args, options)
  }
  backup = libraryBackup(
    library,
    async () => env,
    () => targets,
    run
  )
  await backup.configure(url)
  fail = true
  await writeFile(join(library, 'alpha/SKILL.md'), 'changed')
  await expect(backup.record('Changed')).resolves.toBeUndefined()
  const snapshot = await backup.read()
  expect(snapshot).toHaveProperty(
    'pushError',
    'The version is saved locally, but could not be pushed. Check the remote and your system git credentials, then back up again. No remote history was overwritten.'
  )
  expect(JSON.stringify(snapshot)).not.toContain('credential-fixture')
  backup = libraryBackup(
    library,
    async () => env,
    () => targets,
    run
  )
  expect((await backup.read()).pushError).toBe(snapshot.pushError)
  fail = false
  await backup.now()
  expect(await backup.read()).toHaveProperty('pushError', null)
})

it('records the current skills and tags when retrying setup after failure', async () => {
  await rm(remote, { recursive: true, force: true })
  await expect(backup.configure(url)).rejects.toThrow('Backup is not set up')
  await mkdir(join(library, 'beta'))
  await writeFile(join(library, 'beta/SKILL.md'), 'new skill')
  const index = await readLibraryIndex(library)
  index.skills.alpha.tags.push('new-tag')
  index.skills.beta = { ...index.skills.alpha }
  await writeLibraryIndex(library, index)
  await runGit(['init', '--bare', remote], { cwd: root, env, timeout: 3000 })
  await backup.configure(url)
  const git = (args: string[]): Promise<string> =>
    runGit(['--git-dir', remote, ...args], { cwd: root, env, timeout: 3000 })
  expect(await git(['show', 'main:beta/SKILL.md'])).toBe('new skill')
  expect(JSON.parse(await git(['show', 'main:.library.json'])).skills.alpha.tags).toContain(
    'new-tag'
  )
  expect((await backup.read()).versions).toHaveLength(2)
  await backup.configure(url)
  expect((await backup.read()).versions).toHaveLength(2)
})

const unsupportedNames = [
  'back\\slash.txt',
  '.GIT',
  '.GiT',
  '.git.',
  '.git ',
  '.git. . ',
  '.git:stream',
  '.git. :stream',
  'git~1',
  'GIT~1',
  'git~1. ',
  'git~1:stream',
  '.g\u200cit. :stream',
  'gi\ufefft~1. ',
  'git~1\u202a:stream',
  ...Array.from(
    '\u200c\u200d\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u206a\u206b\u206c\u206d\u206e\u206f\ufeff'
  ).flatMap((char) => [`.git${char}`, `${char}.g${char}it`])
]

it.each(unsupportedNames)('refuses %s before installing any selected skill', async (file) => {
  const source = join(root, 'source')
  for (const name of ['beta', 'gamma']) {
    await writeSkill(join(source, name), name, 'Test', '')
  }
  await writeFile(join(source, 'gamma', file), 'unsupported')
  await expect(
    importSkills(library, { kind: 'folder', location: source }, ['beta', 'gamma'], targets, env)
  ).rejects.toThrow(`The path gamma/${file} has a name library backup does not support.`)
  expect(Object.keys((await readLibraryIndex(library)).skills)).toEqual(['alpha'])
  for (const name of ['beta', 'gamma']) {
    await expect(stat(join(library, name))).rejects.toMatchObject({ code: 'ENOENT' })
    for (const target of targets)
      await expect(stat(join(target, name))).rejects.toMatchObject({ code: 'ENOENT' })
  }
})

it.each(unsupportedNames)(
  'excludes an existing skill with %s while backing up other skills',
  async (file) => {
    await backup.configure(url)
    await mkdir(join(library, 'beta'))
    await writeFile(join(library, 'beta/SKILL.md'), 'bad skill')
    await writeFile(join(library, 'beta', file), 'unsupported')
    const index = await readLibraryIndex(library)
    index.skills.beta = { ...index.skills.alpha }
    index.skills.alpha.tags.push('new-tag')
    await writeLibraryIndex(library, index)
    await writeFile(join(library, 'alpha/SKILL.md'), 'current content')
    await expect(backup.record('Changed')).resolves.toBeUndefined()
    expect(await backup.read()).toMatchObject({
      excluded: [
        {
          name: 'beta',
          message: `The path beta/${file} has a name library backup does not support.`
        }
      ],
      versions: [{ count: 1, reason: 'Changed' }, { count: 1 }]
    })
    const git = (args: string[]): Promise<string> =>
      runGit(['--git-dir', remote, ...args], { cwd: root, env, timeout: 3000 })
    expect(await git(['show', 'main:alpha/SKILL.md'])).toBe('current content')
    const saved = JSON.parse(await git(['show', 'main:.library.json']))
    expect(saved.skills.alpha.tags).toContain('new-tag')
    expect(saved.skills.beta).toBeUndefined()
    expect((await readLibraryIndex(library)).skills.beta).toBeDefined()
    await rm(join(library, 'beta', file))
    await backup.record('Fixed name')
    expect(await backup.read()).toMatchObject({ excluded: [], versions: [{ count: 2 }, {}, {}] })
  }
)

it('reuses remote history when the initial library already matches its latest version', async () => {
  await backup.configure(url)
  const versions = (await backup.read()).versions
  const second = join(root, 'second-library')
  await mkdir(join(second, 'alpha'), { recursive: true })
  await writeFile(join(second, 'alpha/SKILL.md'), 'original')
  await writeLibraryIndex(second, await readLibraryIndex(library))
  const fresh = libraryBackup(
    second,
    async () => env,
    () => [],
    remoteGit
  )
  await fresh.configure(url)
  expect((await fresh.read()).versions).toEqual(versions)
})

it('keeps a left-out skill even when the saved version contains the same name', async () => {
  await backup.configure(url)
  const id = (await backup.read()).versions[0].id
  await writeFile(join(library, 'alpha/SKILL.md'), 'local content')
  const index = await readLibraryIndex(library)
  index.skills.alpha.tags = ['local-tag']
  index.skills.alpha.source = { kind: 'folder', path: '/local-source' }
  await writeLibraryIndex(library, index)
  for (const target of targets) await placeSkill(library, 'alpha', target)
  await writeFile(join(targets[0], 'alpha/SKILL.md'), 'edited copy')
  await writeFile(join(library, 'alpha/git~1'), 'unsupported')
  const before = await readLibraryIndex(library)
  const result = await backup.restore(id)
  expect(await readLibraryIndex(library)).toEqual(before)
  expect(result).toMatchObject({ updated: 0, edited: [], failed: [], kept: ['alpha'] })
  expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toBe('local content')
  expect(await readFile(join(library, 'alpha/git~1'), 'utf8')).toBe('unsupported')
  expect(await readFile(join(targets[0], 'alpha/SKILL.md'), 'utf8')).toBe('edited copy')
  expect(await readFile(join(targets[1], 'alpha/SKILL.md'), 'utf8')).toBe('local content')
  expect(
    vi.mocked(fs.rename).mock.calls.some(([source]) => source === join(library, 'alpha'))
  ).toBe(false)
  expect((await backup.read()).excluded.map((item) => item.name)).toEqual(['alpha'])
})

it('reads a 50-skill library without staging or per-skill git commands', async () => {
  const index = await addSkills(Array.from({ length: 49 }, (_, i) => `skill-${i + 1}`))
  await backup.configure(url)
  calls.length = 0
  expect((await backup.read()).versions[0].count).toBe(50)
  expect(calls.some((args) => args.includes('add'))).toBe(false)
  expect(calls.some((args) => args.some((arg) => Object.hasOwn(index.skills, arg)))).toBe(false)
})

it('records a 50-skill library with one git add', async () => {
  await backup.configure(url)
  await addSkills(Array.from({ length: 49 }, (_, i) => `skill-${i + 1}`))
  calls.length = 0
  await backup.record('Changed')
  expect(calls.filter((args) => args.includes('add'))).toHaveLength(1)
  expect((await backup.read()).versions[0]).toMatchObject({ count: 50, reason: 'Changed' })
})

it('leaves out only the skill whose staged path git rejects, including on a fresh reader', async () => {
  await backup.configure(url)
  await mkdir(join(library, 'beta'))
  await writeFile(join(library, 'beta/SKILL.md'), 'beta')
  await writeFile(join(library, 'beta/future-name'), 'unsupported by git')
  const index = await readLibraryIndex(library)
  index.skills.beta = { ...index.skills.alpha }
  await writeLibraryIndex(library, index)
  await writeFile(join(library, 'alpha/SKILL.md'), 'new alpha')
  const refusing: GitSkillRunner = async (args, options) => {
    calls.push(args)
    if (args.includes('add')) {
      const paths = args.slice(args.indexOf('--') + 1)
      if (
        (paths.includes('.') || paths.includes('beta')) &&
        (await fs.readdir(join(library, 'beta'))).includes('future-name')
      ) {
        // Git refuses invalid paths before staging any files.
        throw Object.assign(new Error('git refused a path'), {
          stderr: "error: invalid path 'beta/future-name'\nfatal: adding files failed\n"
        })
      }
    }
    return remoteGit(args, options)
  }
  const create = (): ReturnType<typeof libraryBackup> =>
    libraryBackup(
      library,
      async () => env,
      () => targets,
      refusing
    )
  calls.length = 0
  await expect(create().record('Changed')).resolves.toBeUndefined()
  expect(calls.filter((args) => args.includes('add')).map((args) => args.at(-1))).toEqual([
    '.',
    'alpha',
    'beta',
    '.library.json'
  ])
  calls.length = 0
  expect(await create().read()).toMatchObject({
    excluded: [
      {
        name: 'beta',
        message: 'The path beta/future-name has a name library backup does not support.'
      }
    ],
    versions: [{ count: 1, reason: 'Changed' }, { count: 1 }]
  })
  expect(calls.some((args) => args.includes('add'))).toBe(false)
  const git = (args: string[]): Promise<string> =>
    runGit(['--git-dir', remote, ...args], { cwd: root, env, timeout: 3000 })
  expect(await git(['show', 'main:alpha/SKILL.md'])).toBe('new alpha')
  expect(await git(['ls-tree', '--name-only', 'main'])).not.toContain('beta')
  expect(JSON.parse(await git(['show', 'main:.library.json'])).skills.beta).toBeUndefined()
  expect((await readLibraryIndex(library)).skills.beta).toEqual(index.skills.beta)
  await rm(join(library, 'beta/future-name'))
  backup = create()
  expect((await backup.read()).excluded.map((item) => item.name)).toEqual(['beta'])
  await backup.record('Fixed name')
  expect(await backup.read()).toMatchObject({ excluded: [], versions: [{ count: 2 }, {}, {}] })
})

it('does not persist name-check exclusions after the name is fixed', async () => {
  await backup.configure(url)
  await writeFile(join(library, 'alpha/git~1'), 'unsupported')
  await backup.record('Changed')
  expect((await backup.read()).excluded.map((item) => item.name)).toEqual(['alpha'])
  expect(
    JSON.parse(
      await remoteGit(['config', '--local', '--get', 'molylab.excluded'], {
        cwd: library,
        env,
        timeout: 3000
      })
    )
  ).toEqual([])
  await rm(join(library, 'alpha/git~1'))
  expect((await backup.read()).excluded).toEqual([])
})

it('keeps a git-refused skill in place when restoring without saved exclusions', SLOW, async () => {
  await backup.configure(url)
  const id = (await backup.read()).versions[0].id
  await addSkills(['beta'])
  for (const target of targets) await placeSkill(library, 'beta', target)
  await writeFile(join(library, 'beta/future-name'), 'unsupported by git')
  const before = (await readLibraryIndex(library)).skills.beta
  await remoteGit(['config', '--local', '--unset', 'molylab.excluded'], {
    cwd: library,
    env,
    timeout: 3000
  })
  const refusing: GitSkillRunner = (args, options) => {
    if (args.includes('add') && ['.', 'beta'].includes(args.at(-1) ?? ''))
      return Promise.reject(
        Object.assign(new Error('git refused a path'), {
          stderr: "error: invalid path 'beta/future-name'\nfatal: adding files failed\n"
        })
      )
    return remoteGit(args, options)
  }
  backup = libraryBackup(
    library,
    async () => env,
    () => targets,
    refusing
  )
  expect((await backup.read()).excluded).toEqual([])
  expect(await backup.restore(id)).toMatchObject({ kept: ['beta'] })
  expect((await readLibraryIndex(library)).skills.beta).toEqual(before)
  expect(await readFile(join(library, 'beta/SKILL.md'), 'utf8')).toBe('original')
  expect(await readFile(join(library, 'beta/future-name'), 'utf8')).toBe('unsupported by git')
  for (const target of targets)
    expect(await readFile(join(target, 'beta/SKILL.md'), 'utf8')).toBe('original')
  expect(vi.mocked(fs.rename).mock.calls.some(([source]) => source === join(library, 'beta'))).toBe(
    false
  )
  expect((await backup.read()).excluded.map((item) => item.name)).toEqual(['beta'])
})

it('does not turn an unrelated git staging failure into a left-out skill', async () => {
  await backup.configure(url)
  const failing: GitSkillRunner = (args, options) =>
    args.includes('add')
      ? Promise.reject(
          Object.assign(new Error('disk failure'), { stderr: 'fatal: unable to write index' })
        )
      : remoteGit(args, options)
  await expect(
    libraryBackup(
      library,
      async () => env,
      () => targets,
      failing
    ).record('Changed')
  ).rejects.toThrow('Could not back up')
  expect((await backup.read()).versions).toHaveLength(1)
})

it.each(['.gitignore', '.github', '.gitconfig', 'git~10', '.gitx', '.git\n', '.git\u200b'])(
  'allows %s when it is not a git directory alias',
  (name) => expect(() => checkBackupPath(`alpha/${name}`)).not.toThrow()
)

it('journals restored additions, updates and removals after changing the library', async () => {
  await backup.configure(url)
  await addSkills(['beta', 'unchanged'])
  await backup.record('two')
  const version = (await backup.read()).versions[0].id
  await rm(join(library, 'beta'), { recursive: true })
  const index = await readLibraryIndex(library)
  delete index.skills.beta
  await writeLibraryIndex(library, index)
  await addSkills(['gamma'])
  await writeFile(join(library, 'alpha/SKILL.md'), 'changed')
  const changed = await readLibraryIndex(library)
  changed.skills.alpha.hash = await hashSkillFolder(join(library, 'alpha'))
  await writeLibraryIndex(library, changed)
  await backup.restore(version)
  expect(
    (await readSkillActivity(library)).reverse().map(({ skill, action }) => ({ skill, action }))
  ).toEqual([
    { skill: 'alpha', action: 'updated' },
    { skill: 'gamma', action: 'removed' },
    { skill: 'beta', action: 'added' }
  ])
})

it('records the restored state even when writing its journal fails', async () => {
  await backup.configure(url)
  const version = (await backup.read()).versions[0].id
  await writeFile(join(library, 'alpha/SKILL.md'), 'changed')
  const changed = await readLibraryIndex(library)
  changed.skills.alpha.hash = await hashSkillFolder(join(library, 'alpha'))
  await writeLibraryIndex(library, changed)
  await rm(join(library, '.activity.jsonl'))
  await mkdir(join(library, '.activity.jsonl'))
  await expect(backup.restore(version)).rejects.toThrow()
  expect((await backup.read()).versions[0]).toMatchObject({ reason: 'Restored library' })
})
