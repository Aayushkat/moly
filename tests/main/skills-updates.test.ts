import { afterEach, expect, it, vi } from 'vitest'
import { mkdir, readFile, rm, writeFile, readdir, rename, cp } from 'node:fs/promises'
import * as errors from '../../src/shared/errors'
import * as placementState from '../../src/main/skills/placement-state'
import * as contentHash from '../../src/main/skills/content-hash'
import { join } from 'node:path'
import { skillUpdates } from '../../src/main/skills/updates'
import * as libraryIndex from '../../src/main/skills/library-index'
import { writeLibraryIndex, readLibraryIndex } from '../../src/main/skills/library-index'
import { hashSkillFolder } from '../../src/main/skills/content-hash'
import { placeSkill } from '../../src/main/skills/placement'
import { classifyPlacement } from '../../src/main/skills/placement-state'
import { tempRoot, skillMarkdown } from '../fixtures/skills'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
async function fixture(): Promise<{
  root: string
  library: string
  source: string
  targets: string[]
  service: ReturnType<typeof skillUpdates>
}> {
  const root = tempRoot('skill-updates')
  const library = join(root, 'library'),
    source = join(root, 'source')
  for (const folder of [source, join(library, 'alpha')]) {
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'SKILL.md'), skillMarkdown('alpha', 'First', 'Old instructions'))
  }
  await writeLibraryIndex(library, {
    version: 1,
    skills: {
      alpha: {
        source: { kind: 'folder', path: source },
        hash: await hashSkillFolder(source),
        tags: [],
        addedAt: 'today'
      }
    }
  })
  const targets = [join(root, 'current'), join(root, 'edited'), join(root, 'outdated')]
  for (const target of targets) await placeSkill(library, 'alpha', target)
  await writeFile(join(targets[1], 'alpha', 'SKILL.md'), 'My edits')
  const service = skillUpdates(
    library,
    () => targets,
    async () => ({}),
    () => {}
  )
  return { root, library, source, targets, service }
}
it('hashes folder sources, previews old/new SKILL.md, updates the library and all unedited copies in one step', async () => {
  const { library, source, targets, service } = await fixture()
  expect((await service.checkSkillUpdates()).updates).toEqual([])
  await writeFile(join(source, 'SKILL.md'), skillMarkdown('alpha', 'Second', 'New instructions'))
  const checked = await service.checkSkillUpdates()
  expect(checked.updates[0]).toMatchObject({
    name: 'alpha',
    kind: 'folder',
    before: expect.stringContaining('Old instructions'),
    after: expect.stringContaining('New instructions')
  })
  expect(await readFile(join(library, 'alpha', 'SKILL.md'), 'utf8')).toContain('Old')
  const result = await service.updateSkill('alpha')
  expect(result.updated).toBe(2)
  expect(result.edited).toEqual([join(targets[1], 'alpha')])
  expect(await readFile(join(targets[1], 'alpha', 'SKILL.md'), 'utf8')).toBe('My edits')
  for (const dir of [library, targets[0], targets[2]])
    expect(await readFile(join(dir, 'alpha', 'SKILL.md'), 'utf8')).toContain('New instructions')
  expect((await service.readSkillUpdates()).updates).toEqual([])
  expect((await readLibraryIndex(library)).skills.alpha.hash).toBe(
    await hashSkillFolder(join(library, 'alpha'))
  )
})
it('persists explicit modes, defaults to tell me, and automatic updates skip edited copies', async () => {
  const { library, source, service } = await fixture()
  expect((await service.readSkillUpdates()).mode).toBe('notify')
  await service.setSkillUpdateMode('auto')
  await writeFile(join(source, 'extra.txt'), 'changed')
  await service.checkSkillUpdates()
  expect(await readFile(join(library, 'alpha', 'extra.txt'), 'utf8')).toBe('changed')
  expect(
    (
      await skillUpdates(
        library,
        () => [],
        async () => ({}),
        () => {}
      ).readSkillUpdates()
    ).mode
  ).toBe('auto')
  await service.setSkillUpdateMode('off')
  expect((await service.readSkillUpdates()).mode).toBe('off')
})
it('keeps failed placements outdated and retries without fetching the source again', async () => {
  const { library, source, targets, service } = await fixture()
  const failedTarget = targets[2]
  const { chmod } = await import('node:fs/promises')
  await chmod(failedTarget, 0o500)
  await writeFile(join(source, 'extra.txt'), 'changed')
  await service.checkSkillUpdates()
  const result = await service.updateSkill('alpha')
  expect(result.failed).toHaveLength(1)
  expect(result.failed[0].path).toBe(join(failedTarget, 'alpha'))
  expect(
    await classifyPlacement(failedTarget, 'alpha', await hashSkillFolder(join(library, 'alpha')))
  ).toBe('outdated')
  await chmod(failedTarget, 0o700)
  await rm(source, { recursive: true })
  const retried = await service.updateSkill('alpha')
  expect(retried.failed).toEqual([])
  expect(
    await classifyPlacement(failedTarget, 'alpha', await hashSkillFolder(join(library, 'alpha')))
  ).toBe('current')
})
it('checks git with ls-remote against the recorded commit using a fake runner and reports sanitized failures', async () => {
  const { library } = await fixture()
  const index = await readLibraryIndex(library)
  index.skills.alpha.source = {
    kind: 'git',
    url: 'https://example.test/repo',
    ref: 'main',
    subpath: 'skills/alpha',
    commit: 'a'.repeat(40)
  }
  await writeLibraryIndex(library, index)
  const run = vi.fn<import('../../src/main/skills/sources/git').GitSkillRunner>(
    async () => `${'a'.repeat(40)}\trefs/heads/main\n`
  )
  const service = skillUpdates(
    library,
    () => [],
    async () => ({ GIT_SSH_COMMAND: 'ssh -i /custom/key' }),
    () => {},
    run
  )
  expect((await service.checkSkillUpdates()).updates).toEqual([])
  expect(run.mock.calls[0]?.[0]).toEqual([
    'ls-remote',
    '--',
    'https://example.test/repo',
    'refs/heads/main',
    'refs/tags/main',
    'refs/tags/main^{}'
  ])
  expect(run.mock.calls[0]?.[1].env.GIT_SSH_COMMAND).toBe(
    'ssh -i /custom/key -o BatchMode=yes -o StrictHostKeyChecking=yes'
  )
  run.mockRejectedValueOnce({ stderr: 'secret credential', killed: true })
  const failed = await service.checkSkillUpdates()
  expect(failed.errors[0].message).toContain('60 seconds')
  expect(JSON.stringify(failed)).not.toContain('secret')
})
it('previews and updates a git subfolder with a fake runner, records the new commit and removes clone folders', async () => {
  const { library, targets } = await fixture()
  const index = await readLibraryIndex(library)
  const commit = 'b'.repeat(40)
  index.skills.alpha.source = {
    kind: 'git',
    url: 'https://example.test/repo',
    ref: '',
    subpath: 'skills/alpha',
    commit: 'a'.repeat(40)
  }
  await writeLibraryIndex(library, index)
  const clones: string[] = []
  const run = vi.fn(async (args: string[]) => {
    if (args[0] === 'ls-remote') return `${commit}\tHEAD\n`
    if (args.includes('clone')) {
      const repo = args.at(-1)
      if (!repo) throw new Error('Missing clone path')
      clones.push(repo)
      await mkdir(join(repo, 'skills/alpha'), { recursive: true })
      await writeFile(
        join(repo, 'skills/alpha/SKILL.md'),
        skillMarkdown('alpha', 'Updated', 'New git instructions')
      )
      return ''
    }
    return commit
  })
  const service = skillUpdates(
    library,
    () => targets,
    async () => ({ PATH: '/fake' }),
    () => {},
    run
  )
  const checked = await service.checkSkillUpdates()
  expect(checked.updates[0]).toMatchObject({
    kind: 'git',
    oldVersion: 'a'.repeat(40),
    newVersion: commit,
    after: expect.stringContaining('New git')
  })
  expect((await service.updateSkill('alpha')).updated).toBe(2)
  expect((await readLibraryIndex(library)).skills.alpha.source).toMatchObject({ commit })
  for (const clone of clones) await expect(readdir(clone)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(run.mock.calls[0]?.[0]).toEqual(['ls-remote', '--', 'https://example.test/repo', 'HEAD'])
})
it('does not apply a source that changed after preview and ignores archives', async () => {
  const { library, source, service } = await fixture()
  await writeFile(join(source, 'extra'), 'preview')
  await service.checkSkillUpdates()
  await writeFile(join(source, 'extra'), 'surprise')
  await expect(service.updateSkill('alpha')).rejects.toThrow('changed since the check')
  await expect(readFile(join(library, 'alpha', 'extra'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect((await readdir(library)).filter((name) => name.startsWith('.update-'))).toEqual([])
  const index = await readLibraryIndex(library)
  index.skills.alpha.source = { kind: 'zip', file: '/no/archive.zip' }
  await writeLibraryIndex(library, index)
  expect((await service.checkSkillUpdates()).updates).toEqual([])
})
it('hashes only importable content so skipped files do not cause perpetual folder updates', async () => {
  const { source, service } = await fixture()
  await mkdir(join(source, '.git'))
  await writeFile(join(source, '.git/index'), 'not skill content')
  expect((await service.checkSkillUpdates()).updates).toEqual([])
  await writeFile(join(source, 'new.txt'), 'content')
  await service.checkSkillUpdates()
  await service.updateSkill('alpha')
  expect((await service.checkSkillUpdates()).updates).toEqual([])
})
it('stops scheduled git work on abort before changing the library', async () => {
  const { library } = await fixture()
  const index = await readLibraryIndex(library)
  index.skills.alpha.source = {
    kind: 'git',
    url: 'https://example.test/repo',
    ref: '',
    subpath: '',
    commit: 'a'.repeat(40)
  }
  await writeLibraryIndex(library, index)
  const abort = new AbortController()
  const run = vi.fn(async () => {
    abort.abort()
    throw new Error('cancelled')
  })
  const service = skillUpdates(
    library,
    () => [],
    async () => ({}),
    () => {},
    run,
    abort.signal
  )
  expect((await service.checkSkillUpdates()).updates).toEqual([])
  expect(run).toHaveBeenCalledOnce()
  expect((await service.updateSkill('alpha')).failed).toEqual([])
  expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toContain('Old instructions')
})
it('keeps missing previously managed projects outdated across checks and retries without recreating them', async () => {
  const { root, library, source, targets, service } = await fixture()
  await service.checkSkillUpdates()
  const parked = join(root, 'parked-project')
  const { rename } = await import('node:fs/promises')
  await rename(targets[2], parked)
  await writeFile(join(source, 'extra'), 'new')
  await service.checkSkillUpdates()
  expect((await service.updateSkill('alpha')).failed).toEqual([
    expect.objectContaining({ path: join(targets[2], 'alpha') })
  ])
  await expect(readdir(targets[2])).rejects.toMatchObject({ code: 'ENOENT' })
  const restarted = skillUpdates(
    library,
    () => targets,
    async () => ({}),
    () => {}
  )
  expect((await restarted.updateSkill('alpha')).failed).toHaveLength(1)
  await rename(parked, targets[2])
  expect((await restarted.updateSkill('alpha')).updated).toBe(1)
  expect(
    await classifyPlacement(targets[2], 'alpha', await hashSkillFolder(join(library, 'alpha')))
  ).toBe('current')
})
it('never previews a git SKILL.md link outside the source checkout', async () => {
  const { root, library } = await fixture()
  const secret = join(root, 'outside.txt')
  await writeFile(secret, skillMarkdown('alpha', 'Private', 'private-content'))
  const index = await readLibraryIndex(library)
  index.skills.alpha.source = {
    kind: 'git',
    url: 'https://example.test/repo',
    ref: '',
    subpath: '',
    commit: 'a'.repeat(40)
  }
  await writeLibraryIndex(library, index)
  const { symlink } = await import('node:fs/promises')
  const run = async (args: string[]): Promise<string> => {
    if (args[0] === 'ls-remote') return `${'b'.repeat(40)}\tHEAD\n`
    if (args.includes('clone')) {
      const repo = args.at(-1)
      if (!repo) throw new Error('Missing clone path')
      await mkdir(repo)
      await symlink(secret, join(repo, 'SKILL.md'))
      return ''
    }
    return 'b'.repeat(40)
  }
  const result = await skillUpdates(
    library,
    () => [],
    async () => ({}),
    () => {},
    run
  ).checkSkillUpdates()
  expect(result.updates).toEqual([])
  expect(result.errors).toHaveLength(1)
  expect(JSON.stringify(result)).not.toContain('private-content')
})
it('updates an already outdated copy and leaves foreign or absent copies alone', async () => {
  const { root, library, source, targets, service } = await fixture()
  const stampPath = join(targets[2], 'alpha/.molylab-skill.json')
  const stamp = await readFile(stampPath, 'utf8')
  await writeFile(stampPath, stamp.replace(/"libraryHash":"[^"]*"/, '"libraryHash":"previous"'))
  const foreign = join(root, 'foreign')
  await mkdir(join(foreign, 'alpha'), { recursive: true })
  await writeFile(join(foreign, 'alpha/SKILL.md'), 'Unmanaged text')
  targets.push(foreign, join(root, 'absent'))
  await writeFile(join(source, 'new-file'), 'content')
  await service.checkSkillUpdates()
  expect((await service.updateSkill('alpha')).updated).toBe(2)
  expect(await readFile(join(foreign, 'alpha/SKILL.md'), 'utf8')).toBe('Unmanaged text')
  await expect(readdir(join(root, 'absent'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(
    await classifyPlacement(targets[2], 'alpha', await hashSkillFolder(join(library, 'alpha')))
  ).toBe('current')
})

it('restores the library and index when the update cannot save its metadata', async () => {
  const { library, source, targets, service } = await fixture()
  await writeFile(join(source, 'new'), 'content')
  await service.checkSkillUpdates()
  const previous = await readLibraryIndex(library)
  vi.spyOn(libraryIndex, 'writeLibraryIndex').mockRejectedValueOnce(new Error('write blocked'))
  await expect(service.updateSkill('alpha')).rejects.toThrow('write blocked')
  expect(await readLibraryIndex(library)).toEqual(previous)
  await expect(readFile(join(library, 'alpha/new'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(
    await classifyPlacement(targets[0], 'alpha', await hashSkillFolder(join(library, 'alpha')))
  ).toBe('current')
  expect((await readdir(library)).filter((name) => name.startsWith('.update-'))).toEqual([])
})

it('publishes checks, mode changes and updates, and resets automatic results on the next check', async () => {
  const { library, source, targets } = await fixture()
  const changed = vi.fn<(snapshot: import('../../src/shared/types').SkillUpdatesSnapshot) => void>()
  const service = skillUpdates(
    library,
    () => targets,
    async () => ({}),
    changed
  )
  await service.setSkillUpdateMode('auto')
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'auto' }))
  await writeFile(join(source, 'extra'), 'new')
  await service.checkSkillUpdates()
  expect(changed).toHaveBeenLastCalledWith(
    expect.objectContaining({ checking: false, autoUpdated: ['alpha'] })
  )
  expect((await service.readSkillUpdates()).results.alpha.updated).toBe(2)
  await service.checkSkillUpdates()
  expect(changed).toHaveBeenLastCalledWith(
    expect.objectContaining({ autoUpdated: [], results: {} })
  )
  await service.updateSkill('alpha')
  expect(changed).toHaveBeenLastCalledWith(
    expect.objectContaining({ results: { alpha: expect.objectContaining({ updated: 0 }) } })
  )
  service.forget(['alpha'])
  expect((await service.readSkillUpdates()).results).toEqual({})
})

it('forgets a copy deleted by hand when its skills folder is still present', async () => {
  const { library, source, targets, service } = await fixture()
  await service.checkSkillUpdates()
  await writeFile(join(source, 'extra'), 'new')
  await service.checkSkillUpdates()
  await rm(join(targets[2], 'alpha'), { recursive: true })
  const result = await service.updateSkill('alpha')
  expect(result.failed).toEqual([])
  expect((await readLibraryIndex(library)).skills.alpha.placements).not.toContain(targets[2])
  expect(await readdir(targets[2])).toEqual([])
})

it('clears stale placement failures as soon as a new check starts', async () => {
  const { source, targets, service } = await fixture()
  await service.checkSkillUpdates()
  await rm(targets[2], { recursive: true })
  expect((await service.updateSkill('alpha')).failed).toHaveLength(1)
  await rm(source, { recursive: true })
  const checked = await service.checkSkillUpdates()
  expect(checked.errors).toHaveLength(1)
  expect(checked.results).toEqual({})
})

it('honors cancellation immediately before replacing a checked library entry', async () => {
  const { library, source, targets } = await fixture()
  const abort = new AbortController()
  const service = skillUpdates(
    library,
    () => targets,
    async () => ({}),
    () => {},
    undefined,
    abort.signal
  )
  await writeFile(join(source, 'extra'), 'new')
  await service.checkSkillUpdates()
  abort.abort()
  await expect(service.updateSkill('alpha')).rejects.toThrow()
  await expect(readFile(join(library, 'alpha/extra'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect((await readdir(library)).filter((name) => name.startsWith('.update-'))).toEqual([])
})

it.each(['check', 'update'] as const)(
  'recovers an interrupted update before the next %s and allows updating again',
  async (action) => {
    const { library, source, service } = await fixture()
    await writeFile(join(source, 'extra'), 'new')
    const stage = join(library, '.update-interrupted')
    await mkdir(stage)
    await writeFile(join(stage, 'skill-name'), 'alpha')
    await cp(source, join(stage, 'next'), { recursive: true })
    await rename(join(library, 'alpha'), join(stage, 'previous'))
    if (action === 'check') {
      expect((await service.checkSkillUpdates()).errors).toEqual([])
    } else {
      expect((await service.updateSkill('alpha')).failed).toEqual([])
    }
    expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toContain('Old instructions')
    await expect(readdir(stage)).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await service.checkSkillUpdates()).updates).toHaveLength(1)
    await service.updateSkill('alpha')
    expect(await readFile(join(library, 'alpha/extra'), 'utf8')).toBe('new')
  }
)

it('recovers a complete next folder when an interrupted stage has no previous folder', async () => {
  const { library, service } = await fixture()
  const stage = join(library, '.update-interrupted')
  await mkdir(stage)
  await writeFile(join(stage, 'skill-name'), 'alpha')
  await rename(join(library, 'alpha'), join(stage, 'next'))
  await writeFile(join(stage, 'next/extra'), 'Recovered new version')
  expect((await service.checkSkillUpdates()).errors).toEqual([])
  expect(await readFile(join(library, 'alpha/extra'), 'utf8')).toBe('Recovered new version')
  expect((await readLibraryIndex(library)).skills.alpha.hash).toBe(
    await hashSkillFolder(join(library, 'alpha'))
  )
  await expect(readdir(stage)).rejects.toMatchObject({ code: 'ENOENT' })
})

it.each(['check', 'update'] as const)(
  'discards an incomplete stage before %s when the library is intact',
  async (action) => {
    const { library, service } = await fixture()
    const stage = join(library, '.update-incomplete')
    await mkdir(join(stage, 'next'), { recursive: true })
    await writeFile(join(stage, 'skill-name'), 'alpha')
    await writeFile(join(stage, 'next/extra'), 'Partial copy')
    if (action === 'check') expect((await service.checkSkillUpdates()).errors).toEqual([])
    else expect((await service.updateSkill('alpha')).failed).toEqual([])
    expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toContain('Old instructions')
    await expect(readdir(stage)).rejects.toMatchObject({ code: 'ENOENT' })
  }
)

it.each(['installed', 'partial'] as const)(
  'restores the indexed previous version over an uncommitted %s library folder',
  async (state) => {
    const { library, source, service } = await fixture()
    const previous = await readLibraryIndex(library)
    const stage = join(library, '.update-interrupted')
    await mkdir(stage)
    await writeFile(join(stage, 'skill-name'), 'alpha')
    await rename(join(library, 'alpha'), join(stage, 'previous'))
    if (state === 'installed') await cp(source, join(library, 'alpha'), { recursive: true })
    else await mkdir(join(library, 'alpha'))
    await writeFile(join(library, 'alpha/extra'), 'Uncommitted content')
    expect((await service.checkSkillUpdates()).errors).toEqual([])
    expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toContain('Old instructions')
    await expect(readFile(join(library, 'alpha/extra'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await readLibraryIndex(library)).skills.alpha.hash).toBe(previous.skills.alpha.hash)
    expect(await hashSkillFolder(join(library, 'alpha'))).toBe(previous.skills.alpha.hash)
    await expect(readdir(stage)).rejects.toMatchObject({ code: 'ENOENT' })
  }
)

it.each(['previous', 'next'] as const)(
  'recovers %s using the recorded skill even when its marker names another library skill',
  async (version) => {
    const { library, service } = await fixture()
    await mkdir(join(library, 'beta'))
    await writeFile(join(library, 'beta/SKILL.md'), skillMarkdown('beta', 'Other', 'Beta'))
    const index = await readLibraryIndex(library)
    index.skills.beta = {
      ...index.skills.alpha,
      source: { kind: 'adopted', path: '/beta' },
      hash: await hashSkillFolder(join(library, 'beta'))
    }
    await writeLibraryIndex(library, index)
    const betaHash = await hashSkillFolder(join(library, 'beta'))
    const stage = join(library, '.update-interrupted')
    await mkdir(stage)
    await writeFile(join(stage, 'skill-name'), 'alpha')
    await rename(join(library, 'alpha'), join(stage, version))
    await writeFile(
      join(stage, version, 'SKILL.md'),
      skillMarkdown('beta', 'Edited alpha', 'Alpha content')
    )
    expect((await service.checkSkillUpdates()).errors).toEqual([])
    expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toContain('Alpha content')
    expect(await hashSkillFolder(join(library, 'beta'))).toBe(betaHash)
    expect((await readLibraryIndex(library)).skills.beta).toEqual(index.skills.beta)
    expect((await readLibraryIndex(library)).skills.alpha.hash).toBe(
      await hashSkillFolder(join(library, 'alpha'))
    )
    await expect(readdir(stage)).rejects.toMatchObject({ code: 'ENOENT' })
  }
)

it('records the skill before moving the library into the update stage', async () => {
  const { library, source, service } = await fixture()
  await writeFile(join(source, 'extra'), 'new')
  await service.checkSkillUpdates()
  const hashFolder = contentHash.hashSkillFolder
  let recorded = false
  vi.spyOn(contentHash, 'hashSkillFolder').mockImplementation(async (folder) => {
    if (folder.startsWith(join(library, '.update-')) && folder.endsWith('/next')) {
      expect(await readFile(join(folder, '..', 'skill-name'), 'utf8')).toBe('alpha')
      expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toContain('Old instructions')
      recorded = true
    }
    return hashFolder(folder)
  })
  await service.updateSkill('alpha')
  expect(recorded).toBe(true)
})

it.each([null, '../alpha', 'unindexed'])(
  'removes a stage without version folders despite an unusable skill record (%s)',
  async (name) => {
    const { library, service } = await fixture()
    const stage = join(library, '.update-empty')
    await mkdir(stage)
    if (name !== null) await writeFile(join(stage, 'skill-name'), name)
    expect((await service.checkSkillUpdates()).errors).toEqual([])
    await expect(readdir(stage)).rejects.toMatchObject({ code: 'ENOENT' })
  }
)

it.each([null, '../alpha', 'unindexed'])(
  'preserves an interrupted stage with an unusable skill record (%s)',
  async (name) => {
    const { library, service } = await fixture()
    const stage = join(library, '.update-interrupted')
    await mkdir(stage)
    if (name !== null) await writeFile(join(stage, 'skill-name'), name)
    await rename(join(library, 'alpha'), join(stage, 'previous'))
    expect((await service.checkSkillUpdates()).errors).toEqual([
      {
        name: '',
        message: `Cannot identify the skill for the interrupted update at ${stage}. Its files have been preserved.`
      }
    ])
    expect(await readFile(join(stage, 'previous/SKILL.md'), 'utf8')).toContain('Old instructions')
  }
)

it('names a missing folder source instead of reporting unsafe files', async () => {
  const { source, service } = await fixture()
  await rm(source, { recursive: true })
  const checked = await service.checkSkillUpdates()
  expect(checked.errors).toEqual([
    {
      name: 'alpha',
      message: `The source folder ${source} is missing. Restore it, then check again.`
    }
  ])
})

it('keeps the staged version recoverable when saving recovered metadata fails', async () => {
  const { library, service } = await fixture()
  const stage = join(library, '.update-interrupted')
  await mkdir(stage)
  await writeFile(join(stage, 'skill-name'), 'alpha')
  await rename(join(library, 'alpha'), join(stage, 'next'))
  await writeFile(join(stage, 'next/extra'), 'Recovered new version')
  vi.spyOn(libraryIndex, 'writeLibraryIndex').mockRejectedValueOnce(new Error('write blocked'))
  expect((await service.checkSkillUpdates()).errors).toHaveLength(1)
  expect(await readFile(join(stage, 'next/extra'), 'utf8')).toBe('Recovered new version')
  expect((await service.checkSkillUpdates()).errors).toEqual([])
  expect((await readLibraryIndex(library)).skills.alpha.hash).toBe(
    await hashSkillFolder(join(library, 'alpha'))
  )
  await expect(readdir(stage)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('reports an unreadable target only once when checking recorded placements', async () => {
  const { library, targets, service } = await fixture()
  const index = await readLibraryIndex(library)
  index.skills.alpha.placements = [targets[0]]
  await writeLibraryIndex(library, index)
  const copies = placementState.stampedCopies
  vi.spyOn(placementState, 'stampedCopies').mockImplementation(async (dir) => {
    if (dir === targets[0]) throw new Error('Target is unreadable')
    return copies(dir)
  })
  expect((await service.updateSkill('alpha')).failed).toEqual([
    { path: targets[0], message: 'Target is unreadable' }
  ])
})

it('forgets removed skills across previews, errors, results and automatic updates', async () => {
  const { service } = await fixture()
  const snapshot = await service.readSkillUpdates()
  for (const name of ['alpha', 'beta']) {
    snapshot.updates.push({
      name,
      kind: 'folder',
      oldVersion: 'old',
      newVersion: 'new',
      before: 'before',
      after: 'after'
    })
    snapshot.errors.push({ name, message: 'unavailable' })
    snapshot.results[name] = { updated: 0, edited: ['edited'], failed: [] }
    snapshot.autoUpdated.push(name)
  }
  service.forgetRemoved(['alpha'])
  expect(snapshot.updates.map((item) => item.name)).toEqual(['beta'])
  expect(snapshot.errors.map((item) => item.name)).toEqual(['beta'])
  expect(Object.keys(snapshot.results)).toEqual(['beta'])
  expect(snapshot.autoUpdated).toEqual(['beta'])
})

it('keeps an adopted nested placement recorded after updating', async () => {
  const { root, library, targets, service } = await fixture()
  const { adoptSkill } = await import('../../src/main/skills/adopt')
  const nested = join(targets[0], 'group/beta')
  await mkdir(nested, { recursive: true })
  await writeFile(join(nested, 'SKILL.md'), skillMarkdown('beta', 'Nested', 'original'))
  await adoptSkill(
    library,
    targets[0],
    'group/beta',
    targets,
    () => [],
    () => undefined,
    () => 'claude'
  )
  await service.updateSkill('beta')
  expect((await readLibraryIndex(library)).skills.beta.placements).toContain(targets[0])
  expect(await readFile(join(nested, 'SKILL.md'), 'utf8')).toContain('original')
  expect(await readdir(join(root, 'current'))).toContain('group')
})

it('does not attach private git failures as error causes', async () => {
  const { library } = await fixture()
  const index = await readLibraryIndex(library)
  index.skills.alpha.source = {
    kind: 'git',
    url: 'https://example.test/skills',
    ref: 'main',
    subpath: '',
    commit: 'old'
  }
  await writeLibraryIndex(library, index)
  const secret = Object.assign(new Error('private token'), { stderr: 'password' })
  const messages = vi.spyOn(errors, 'messageOf')
  const checker = skillUpdates(
    library,
    () => [],
    async () => ({}),
    () => {},
    async () => {
      throw secret
    }
  )
  expect((await checker.checkSkillUpdates()).errors).toHaveLength(1)
  expect(messages).toHaveBeenCalled()
  for (const [error] of messages.mock.calls) {
    let cause: unknown = error
    while (cause instanceof Error) {
      expect(cause === secret).toBe(false)
      cause = cause.cause
    }
  }
})
