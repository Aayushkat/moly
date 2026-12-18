import * as activity from '../../../src/main/skills/activity'
import { writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BACKUP_URL as url, backupRemote, tempRoot, writeSkill } from '../../fixtures/skills'
import { placementService } from '../../../src/main/skills/placement-service'
import { defaultState } from '../../../src/main/store'
import { paths } from '../../../src/main/paths'
import * as git from '../../../src/main/skills/sources/git'
import { readLibraryIndex } from '../../../src/main/skills/library-index'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
let root: string
let service: ReturnType<typeof placementService>
beforeEach(async () => {
  root = tempRoot('backup-service')
  const library = join(root, 'library')
  const { env, viaRemote } = await backupRemote(root)
  const real = git.runGit
  vi.spyOn(git, 'runGit').mockImplementation((args, options) => real(viaRemote(args), options))
  vi.spyOn(paths, 'skillsLibrary').mockReturnValue(library)
  vi.spyOn(paths, 'claudeBase').mockReturnValue(join(root, 'claude'))
  vi.spyOn(paths, 'codexBase').mockReturnValue(join(root, 'codex'))
  const state = defaultState()
  service = placementService(
    () => state,
    async () => env,
    () => {}
  )
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

it('records library imports, tags, presets, saved edits and automatic updates through the mutation queue', async () => {
  await service.api.configureSkillBackup(url)
  const source = join(root, 'alpha')
  await writeSkill(source, 'alpha', 'Test', 'original\n')
  await service.api.addSkills({ kind: 'folder', location: source }, ['alpha'], [])
  await Promise.all([
    service.api.tagSkills(['alpha'], 'review'),
    service.api.saveSkillPreset({ id: 'review', name: 'Review', skills: ['alpha'] })
  ])
  const before = (await service.api.readSkillBackup()).versions
  expect(before.map((version) => version.count)).toEqual([1, 1, 1, 0])
  await service.api.placeSkill('alpha', 'base:claude', false)
  expect((await service.api.readSkillBackup()).versions).toHaveLength(4)
  await writeSkill(join(root, 'claude/skills/alpha'), 'alpha', 'Test', 'saved edit\n')
  await service.api.saveSkillEdits('alpha', 'base:claude')
  expect((await service.api.readSkillBackup()).versions).toHaveLength(5)
  await writeSkill(source, 'alpha', 'Test', 'automatic update\n')
  await service.api.setSkillUpdateMode('auto')
  await service.api.checkSkillUpdates()
  const after = (await service.api.readSkillBackup()).versions
  expect(after).toHaveLength(6)
  expect((await readLibraryIndex(paths.skillsLibrary())).skills.alpha.tags).toEqual(['review'])
  expect(after.map((version) => version.reason)).toEqual([
    'Updated alpha automatically',
    'Edited alpha',
    'Preset Review saved',
    'Tagged review',
    'Added alpha',
    'Backup enabled'
  ])
})

it('keeps a separate recoverable version for each automatically updated skill', async () => {
  await service.api.configureSkillBackup(url)
  for (const name of ['alpha', 'beta']) {
    const source = join(root, name)
    await writeSkill(source, name, 'Test', 'original\n')
    await service.api.addSkills({ kind: 'folder', location: source }, [name], [])
  }
  await service.api.setSkillUpdateMode('auto')
  for (const name of ['alpha', 'beta'])
    await writeSkill(join(root, name), name, 'Test', 'updated\n')
  await service.api.checkSkillUpdates()
  expect((await service.api.readSkillBackup()).versions).toHaveLength(5)
})

async function importAlpha(): Promise<string> {
  const source = join(root, 'alpha')
  await writeSkill(source, 'alpha', 'Test', 'original\n')
  await service.api.addSkills({ kind: 'folder', location: source }, ['alpha'], [])
  return source
}

it('records tag renames, preset reorder and deletion, and library removal with specific reasons', async () => {
  await service.api.configureSkillBackup(url)
  await importAlpha()
  await service.api.tagSkills(['alpha'], 'review')
  await service.api.renameSkillTag('review', 'ready')
  await service.api.saveSkillPreset({ id: 'a', name: 'First', skills: ['alpha'] })
  await service.api.saveSkillPreset({ id: 'b', name: 'Second', skills: ['alpha'] })
  await service.api.reorderSkillPresets(['b', 'a'])
  await service.api.deleteSkillPreset('a')
  await service.api.removeLibrarySkills(['alpha'])
  expect((await service.api.readSkillBackup()).versions.map((version) => version.reason)).toEqual([
    'Removed 1 skill',
    'Preset deleted',
    'Presets reordered',
    'Preset Second saved',
    'Preset First saved',
    'Renamed tag review',
    'Tagged review',
    'Added alpha',
    'Backup enabled'
  ])
})

it('records a manual source update once with its skill name', async () => {
  await service.api.configureSkillBackup(url)
  const source = await importAlpha()
  await writeSkill(source, 'alpha', 'Test', 'updated\n')
  await service.api.checkSkillUpdates()
  expect((await service.api.readSkillBackup()).versions).toHaveLength(2)
  await service.api.updateSkill('alpha')
  expect((await service.api.readSkillBackup()).versions.map((version) => version.reason)).toEqual([
    'Updated alpha',
    'Added alpha',
    'Backup enabled'
  ])
})

it('records an adopted skill', async () => {
  await service.api.configureSkillBackup(url)
  const source = join(root, 'claude/skills/alpha')
  await writeSkill(source, 'alpha', 'Test', 'foreign\n')
  await expect(service.api.adoptSkill('base:claude', 'alpha')).resolves.toMatchObject({
    kind: 'adopted',
    name: 'alpha'
  })
  expect((await service.api.readSkillBackup()).versions.map((version) => version.reason)).toEqual([
    'Adopted 1 skill',
    'Backup enabled'
  ])
})

it('keeps a local version and the last successful backup time when a library change cannot push', async () => {
  await service.api.configureSkillBackup(url)
  const before = await service.api.readSkillBackup()
  await rm(join(root, 'remote.git'), { recursive: true, force: true })
  await expect(importAlpha()).resolves.toBe(join(root, 'alpha'))
  const after = await service.api.readSkillBackup()
  expect(after.lastBackup).toBe(before.lastBackup)
  expect(after.versions.map((version) => version.reason)).toEqual(['Added alpha', 'Backup enabled'])
})

it('completes a restore offline and records only the before and restored versions', async () => {
  await service.api.configureSkillBackup(url)
  await importAlpha()
  const before = await service.api.readSkillBackup()
  await service.api.tagSkills(['alpha'], 'changed')
  const lastBackup = (await service.api.readSkillBackup()).lastBackup
  await rm(join(root, 'remote.git'), { recursive: true, force: true })
  await expect(service.api.restoreSkillBackup(before.versions[0].id)).resolves.toEqual({
    kept: [],
    updated: 0,
    edited: [],
    failed: []
  })
  const after = await service.api.readSkillBackup()
  expect(after.lastBackup).toBe(lastBackup)
  expect(after.versions.map((version) => version.reason)).toEqual([
    'Restored library',
    'Before restore',
    'Tagged changed',
    'Added alpha',
    'Backup enabled'
  ])
  expect((await readLibraryIndex(paths.skillsLibrary())).skills.alpha.tags).toEqual([])
})

it('reports the push failure for Back up now while retaining the local version', async () => {
  await service.api.configureSkillBackup(url)
  const before = await service.api.readSkillBackup()
  await rm(join(root, 'remote.git'), { recursive: true, force: true })
  await expect(service.api.backUpSkills()).rejects.toThrow(
    'The version is saved locally, but could not be pushed.'
  )
  const after = await service.api.readSkillBackup()
  expect(after.lastBackup).toBe(before.lastBackup)
  expect(after.versions.map((version) => version.reason)).toEqual([
    'Manual backup',
    'Backup enabled'
  ])
})

it('resets all derived update state after restoring, including skills absent from the restored library', async () => {
  await service.api.configureSkillBackup(url)
  const empty = (await service.api.readSkillBackup()).versions[0].id
  const source = await importAlpha()
  await writeSkill(source, 'alpha', 'Test', 'changed\n')
  const snapshot = await service.api.checkSkillUpdates()
  expect(snapshot.updates).toHaveLength(1)
  snapshot.errors.push({ name: 'alpha', message: 'unavailable' })
  snapshot.results.alpha = { updated: 1, edited: [], failed: [] }
  snapshot.autoUpdated.push('alpha')
  await service.api.restoreSkillBackup(empty)
  expect(await service.api.readSkillUpdates()).toEqual({
    mode: 'notify',
    lastCheck: null,
    checking: false,
    updates: [],
    errors: [],
    results: {},
    autoUpdated: []
  })
})

it('removes a deleted library skill from every part of the update snapshot', async () => {
  const source = await importAlpha()
  await writeSkill(source, 'alpha', 'Test', 'changed\n')
  const snapshot = await service.api.checkSkillUpdates()
  expect(snapshot.updates).toHaveLength(1)
  snapshot.errors.push({ name: 'alpha', message: 'unavailable' })
  snapshot.results.alpha = { updated: 0, edited: [], failed: [] }
  snapshot.autoUpdated.push('alpha')
  await service.api.removeLibrarySkills(['alpha'])
  expect(await service.api.readSkillUpdates()).toMatchObject({
    updates: [],
    errors: [],
    results: {},
    autoUpdated: []
  })
})

it('finishes restore follow-ups and keeps restored files when the journal fails', async () => {
  await service.api.configureSkillBackup(url)
  const empty = (await service.api.readSkillBackup()).versions[0].id
  const source = await importAlpha()
  await writeFile(join(source, 'extra'), 'changed')
  await service.api.checkSkillUpdates()
  vi.spyOn(activity, 'appendSkillActivity').mockRejectedValueOnce(new Error('journal blocked'))
  await expect(service.api.restoreSkillBackup(empty)).rejects.toThrow('journal blocked')
  expect((await readLibraryIndex(paths.skillsLibrary())).skills).toEqual({})
  expect((await service.api.readSkillUpdates()).updates).toEqual([])
})
