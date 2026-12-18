import { mkdir, writeFile, readFile, readdir, symlink, rename, rm, rmdir } from 'node:fs/promises'
import * as activity from '../../../src/main/skills/activity'
import * as libraryIndex from '../../../src/main/skills/library-index'
import * as fsSafe from '../../../src/main/config/fs-safe'
import * as zipWrite from '../../../src/main/skills/sources/zip-write'
import { t } from '../../../src/renderer/src/strings/t'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  tagSkills,
  renameSkillTag,
  removeLibrarySkills,
  exportSkillZip
} from '../../../src/main/skills/batch'
import { defaultState } from '../../../src/main/store'
import { placementService } from '../../../src/main/skills/placement-service'
import { placeSkill } from '../../../src/main/skills/placement'
import { extractSkillZip } from '../../../src/main/skills/sources/zip'
import { seedLibrary, tempRoot } from '../../fixtures/skills'
vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
let root: string
let library: string
beforeEach(async () => {
  root = tempRoot('skill-batch')
  library = join(root, 'library')
  await seedLibrary(library, ['alpha', 'beta'], { hash: '', addedAt: '', body: 'body' })
})
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
it('persists tags, deduplicates, renames across the library and deletes without removing skills', async () => {
  await tagSkills(library, ['alpha', 'beta'], ' quality\n')
  await tagSkills(library, ['alpha'], 'quality')
  await tagSkills(library, ['alpha'], 'testing')
  await renameSkillTag(library, 'quality', ' testing\n')
  expect(
    Object.values((await libraryIndex.readLibraryIndex(library)).skills).map((s) => s.tags)
  ).toEqual([['testing'], ['testing']])
  await renameSkillTag(library, 'testing', null)
  expect(
    Object.values((await libraryIndex.readLibraryIndex(library)).skills).map((s) => s.tags)
  ).toEqual([[], []])
})
it('validates the whole selection and tag before changing anything', async () => {
  await expect(tagSkills(library, ['alpha', '../bad'], 'tag')).rejects.toThrow()
  await expect(tagSkills(library, ['alpha'], ' ')).rejects.toThrow()
  expect((await libraryIndex.readLibraryIndex(library)).skills.alpha.tags).toEqual([])
})
it('exports only selected folders into one unique zip in Downloads, preserving nested files', async () => {
  await mkdir(join(library, 'alpha', 'scripts'))
  await writeFile(join(library, 'alpha', 'scripts', 'test.py'), 'print(1)')
  const downloads = join(root, 'Downloads')
  const file = await exportSkillZip(library, ['alpha', 'beta'], downloads)
  expect(file.startsWith(downloads + '/')).toBe(true)
  const extracted = join(root, 'extracted')
  await extractSkillZip(file, extracted)
  expect(await readdir(extracted)).toEqual(['alpha', 'beta'])
  expect(await readFile(join(extracted, 'alpha', 'scripts', 'test.py'), 'utf8')).toBe('print(1)')
  expect(await exportSkillZip(library, ['alpha'], downloads)).not.toBe(file)
})
it('refuses links and invalid selections without creating an archive', async () => {
  await symlink('/etc/passwd', join(library, 'alpha', 'escape'))
  await expect(exportSkillZip(library, ['alpha'], join(root, 'Downloads'))).rejects.toThrow(
    new Error(t('skillBatch.exportUnsafe', { name: 'alpha' }))
  )
  await expect(exportSkillZip(library, [], join(root, 'Downloads'))).rejects.toThrow()
})
it('trashes library folders and stamped copies including edits and recorded nested placements, pruning presets', async () => {
  const target = join(root, 'target', 'skills')
  await placeSkill(library, 'alpha', target)
  await writeFile(join(target, 'alpha', 'edited.txt'), 'keep this in trash')
  await mkdir(join(target, 'group'))
  await rename(join(target, 'alpha'), join(target, 'group', 'nested'))
  const index = await libraryIndex.readLibraryIndex(library)
  index.skills.alpha.placements = [target]
  index.presets = [{ id: 'p', name: 'Test', skills: ['alpha', 'beta'] }]
  await libraryIndex.writeLibraryIndex(library, index)
  await removeLibrarySkills(library, ['alpha'], [], () => [])
  expect(await readdir(join(target, 'group'))).toEqual([])
  expect(await readdir(library)).toEqual(['.activity.jsonl', '.library.json', 'beta'])
  expect((await libraryIndex.readLibraryIndex(library)).presets?.[0].skills).toEqual(['beta'])
  const slots = await readdir(join(root, 'target', '.molylab-trash'))
  expect(
    await readFile(join(root, 'target', '.molylab-trash', slots[0], 'nested', 'edited.txt'), 'utf8')
  ).toContain('keep this')
})
it('keeps foreign replacements and the library entry and reports the conflict', async () => {
  const target = join(root, 'target', 'skills')
  await mkdir(join(target, 'alpha'), { recursive: true })
  await writeFile(join(target, 'alpha', 'SKILL.md'), 'foreign')
  await expect(removeLibrarySkills(library, ['alpha'], [target], () => [])).rejects.toThrow(
    'not managed'
  )
  expect((await libraryIndex.readLibraryIndex(library)).skills.alpha).toBeDefined()
  expect(await readFile(join(target, 'alpha', 'SKILL.md'), 'utf8')).toBe('foreign')
})

it('serializes tag management with other library mutations through the exposed service', async () => {
  await rename(library, join(root, 'skills'))
  library = join(root, 'skills')
  vi.stubEnv('MOLY_HOME', root)
  vi.stubEnv('MOLY_CLAUDE_BASE', join(root, 'claude'))
  vi.stubEnv('MOLY_CODEX_BASE', join(root, 'codex'))
  const state = defaultState()
  const { api, drain } = placementService(
    () => state,
    async () => ({}),
    () => {}
  )
  await Promise.all([api.tagSkills(['alpha'], 'quality'), api.renameSkillTag('quality', 'testing')])
  expect((await libraryIndex.readLibraryIndex(library)).skills.alpha.tags).toEqual(['testing'])
  await api.placeSkill('alpha', 'base:claude', false)
  await api.removeLibrarySkills(['alpha'])
  await drain()
  expect((await libraryIndex.readLibraryIndex(library)).skills.alpha).toBeUndefined()
  expect(await readdir(join(root, 'claude', 'skills'))).toEqual([])
})
it('refuses a stamped folder replaced with a symlink, keeping its destination and library untouched', async () => {
  const target = join(root, 'target')
  await placeSkill(library, 'alpha', target)
  await rename(join(target, 'alpha'), join(root, 'preserved'))
  await symlink(join(root, 'preserved'), join(target, 'alpha'))
  await expect(removeLibrarySkills(library, ['alpha'], [target], () => [])).rejects.toThrow(
    'not managed'
  )
  expect(await readFile(join(root, 'preserved', 'SKILL.md'), 'utf8')).toContain('name: alpha')
  expect((await libraryIndex.readLibraryIndex(library)).skills.alpha).toBeDefined()
})

it('removes every selected library folder to separate trash slots', async () => {
  await removeLibrarySkills(library, ['alpha', 'beta'], [], () => [])
  expect((await libraryIndex.readLibraryIndex(library)).skills).toEqual({})
  expect(await readdir(library)).toEqual(['.activity.jsonl', '.library.json'])
  expect(await readdir(join(root, '.molylab-trash'))).toHaveLength(2)
})

it('records each removed library skill once with user attribution after pruning the index', async () => {
  const index = await libraryIndex.readLibraryIndex(library)
  index.presets = [{ id: 'p', name: 'Test', skills: ['alpha', 'beta'] }]
  await libraryIndex.writeLibraryIndex(library, index)

  await removeLibrarySkills(library, ['alpha', 'beta', 'alpha'], [], () => [])

  expect((await activity.readSkillActivity(library)).reverse()).toEqual([
    { time: expect.any(String), skill: 'alpha', action: 'removed', actor: 'user' },
    { time: expect.any(String), skill: 'beta', action: 'removed', actor: 'user' }
  ])
  expect((await libraryIndex.readLibraryIndex(library)).skills).toEqual({})
  expect((await libraryIndex.readLibraryIndex(library)).presets?.[0].skills).toEqual([])
  await expect(readFile(join(library, 'alpha', 'SKILL.md'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
  await expect(readFile(join(library, 'beta', 'SKILL.md'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
})

it('validates every selected copy before trashing anything or updating the index', async () => {
  const target = join(root, 'target', 'skills')
  await placeSkill(library, 'alpha', target)
  await mkdir(join(target, 'beta'))
  await writeFile(join(target, 'beta', 'SKILL.md'), 'foreign')
  const before = await readFile(join(library, '.library.json'), 'utf8')
  await expect(removeLibrarySkills(library, ['alpha', 'beta'], [target], () => [])).rejects.toThrow(
    'not managed'
  )
  expect(await readFile(join(library, '.library.json'), 'utf8')).toBe(before)
  expect(await readdir(target)).toEqual(['alpha', 'beta'])
  expect(await readdir(library)).toEqual(['.library.json', 'alpha', 'beta'])
  await expect(readdir(join(root, '.molylab-trash'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readdir(join(root, 'target', '.molylab-trash'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
})

it('validates every library folder before trashing selected skills', async () => {
  await rm(join(library, 'beta'), { recursive: true })
  await writeFile(join(library, 'beta'), 'not a folder')
  const before = await readFile(join(library, '.library.json'), 'utf8')
  await expect(removeLibrarySkills(library, ['alpha', 'beta'], [], () => [])).rejects.toThrow(
    t('skills.folderNotDirectory', { path: join(library, 'beta') })
  )
  expect(await readFile(join(library, '.library.json'), 'utf8')).toBe(before)
  expect(await readdir(join(library, 'alpha'))).toEqual(['SKILL.md'])
})

it('preserves path errors without adding an export prefix', async () => {
  await rm(join(library, 'alpha'), { recursive: true })
  await expect(exportSkillZip(library, ['alpha'], join(root, 'Downloads'))).rejects.toThrow(
    new Error(t('errors.fileFailed', { path: join(library, 'alpha'), code: 'ENOENT' }))
  )
})

it.each([new Error('zip failed'), 'unexpected failure'])(
  'wraps unexpected export errors with their detail: %s',
  async (error) => {
    vi.spyOn(fsSafe, 'cpTree').mockRejectedValueOnce(error)
    await expect(exportSkillZip(library, ['alpha'], join(root, 'Downloads'))).rejects.toThrow(
      new Error(
        t('skillBatch.exportFailed', {
          detail: error instanceof Error ? error.message : String(error)
        })
      )
    )
  }
)

it('says the selection is too large for one zip', async () => {
  vi.spyOn(zipWrite, 'writeSkillZip').mockRejectedValueOnce(new zipWrite.ZipTooLarge())
  await expect(exportSkillZip(library, ['alpha'], join(root, 'Downloads'))).rejects.toThrow(
    new Error(t('skillBatch.exportTooLarge'))
  )
})

it('preserves abort errors unchanged', async () => {
  const error = new Error('cancelled')
  error.name = 'AbortError'
  vi.spyOn(fsSafe, 'cpTree').mockRejectedValueOnce(error)
  await expect(exportSkillZip(library, ['alpha'], join(root, 'Downloads'))).rejects.toBe(error)
})

it.each([{ failure: 'copy' }, { failure: 'library' }, { failure: 'index' }])(
  'restores the whole batch when removal fails at $failure',
  async ({ failure }) => {
    const a = join(root, 'a', 'skills')
    const b = join(root, 'b', 'skills')
    await placeSkill(library, 'alpha', a)
    await placeSkill(library, 'beta', b)
    const index = await libraryIndex.readLibraryIndex(library)
    index.presets = [{ id: 'p', name: 'Test', skills: ['alpha', 'beta'] }]
    await libraryIndex.writeLibraryIndex(library, index)
    const before = await readFile(join(library, '.library.json'), 'utf8')
    const activityBefore = await activity.readSkillActivity(library)
    if (failure === 'copy') await writeFile(join(root, 'b', '.molylab-trash'), 'blocked')
    if (failure === 'library') await writeFile(join(root, '.molylab-trash'), 'blocked')
    if (failure === 'index') {
      vi.spyOn(libraryIndex, 'writeLibraryIndex').mockRejectedValueOnce(new Error('index blocked'))
    }
    const error = await removeLibrarySkills(library, ['alpha', 'beta'], [a, b], () => []).catch(
      (cause: unknown) => cause
    )
    expect(error).toBeInstanceOf(Error)
    expect(await readFile(join(library, '.library.json'), 'utf8')).toBe(before)
    for (const [name, target] of [
      ['alpha', a],
      ['beta', b]
    ]) {
      expect(await readFile(join(library, name, 'SKILL.md'), 'utf8')).toContain(`name: ${name}`)
      expect(await readFile(join(target, name, 'SKILL.md'), 'utf8')).toContain(`name: ${name}`)
    }
    expect(await activity.readSkillActivity(library)).toEqual(activityBefore)
    await expect(readFile(join(library, '.activity.jsonl'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    if (error instanceof Error) {
      if (failure === 'index') {
        expect(error.message).toBe(
          t('skillBatch.removeFailedAt', {
            path: library,
            detail: `${failure} blocked`
          })
        )
      } else {
        expect(error.message).toContain(failure === 'library' ? 'alpha' : 'beta')
      }
      expect(error.message).toContain(
        failure === 'copy' ? join(root, 'b', '.molylab-trash') : library
      )
    }
  }
)

it('removes all stamped copies in a target, including nested renamed and edited copies', async () => {
  const target = join(root, 'target', 'skills')
  await placeSkill(library, 'alpha', target)
  await mkdir(join(target, 'group'))
  await placeSkill(library, 'alpha', target, { destination: join(target, 'group', 'custom') })
  await writeFile(join(target, 'group', 'custom', 'edited.txt'), 'preserve')
  await removeLibrarySkills(library, ['alpha'], [target, target], () => [])
  expect(await readdir(target)).toEqual(['group'])
  expect(await readdir(join(target, 'group'))).toEqual([])
  const trash = join(root, 'target', '.molylab-trash')
  const slots = await readdir(trash)
  expect(slots).toHaveLength(2)
  const contents = await Promise.all(slots.map((slot) => readdir(join(trash, slot))))
  const nestedSlot = slots[contents.findIndex((files) => files.includes('custom'))]
  expect(await readFile(join(trash, nestedSlot, 'custom', 'edited.txt'), 'utf8')).toBe('preserve')
})

it.each([
  '\u200b',
  '\u0085',
  'safe\u202etext',
  'safe\u2066text',
  'safe\u200dtext',
  '\u034f',
  '\ufe0f',
  '\u2800'
])('refuses invisible or format tags in both tag actions: %j', async (tag) => {
  await tagSkills(library, ['alpha'], 'visible')
  const before = await readFile(join(library, '.library.json'), 'utf8')
  await expect(tagSkills(library, ['alpha'], tag)).rejects.toThrow(t('skillBatch.invalidTag'))
  await expect(renameSkillTag(library, 'visible', tag)).rejects.toThrow(t('skillBatch.invalidTag'))
  expect(await readFile(join(library, '.library.json'), 'utf8')).toBe(before)
})

it('reports an incomplete rollback when a moved folder cannot be restored', async () => {
  const target = join(root, 'target', 'skills')
  await placeSkill(library, 'alpha', target)
  vi.spyOn(libraryIndex, 'writeLibraryIndex').mockImplementationOnce(async () => {
    await rmdir(target)
    throw new Error('index blocked')
  })
  await expect(removeLibrarySkills(library, ['alpha', 'beta'], [target], () => [])).rejects.toThrow(
    t('skillBatch.restoreFailed', {
      detail: t('skillBatch.removeFailedAt', { path: library, detail: 'index blocked' }),
      restored: t('errors.fileFailed', { path: join(target, 'alpha'), code: 'ENOENT' })
    })
  )
  expect(Object.keys((await libraryIndex.readLibraryIndex(library)).skills)).toEqual([
    'alpha',
    'beta'
  ])
  expect(await activity.readSkillActivity(library)).toEqual([])
  for (const name of ['alpha', 'beta'])
    expect(await readFile(join(library, name, 'SKILL.md'), 'utf8')).toContain(`name: ${name}`)
  await expect(readFile(join(target, 'alpha', 'SKILL.md'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
})

it('keeps removed skills removed and prior journal entries when a journal write fails', async () => {
  const append = activity.appendSkillActivity
  vi.spyOn(activity, 'appendSkillActivity')
    .mockImplementationOnce(append)
    .mockRejectedValueOnce(new Error('activity blocked'))
  await expect(removeLibrarySkills(library, ['alpha', 'beta'], [], () => [])).rejects.toThrow(
    'activity blocked'
  )
  expect((await libraryIndex.readLibraryIndex(library)).skills).toEqual({})
  await expect(readFile(join(library, 'alpha/SKILL.md'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readFile(join(library, 'beta/SKILL.md'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(
    (await activity.readSkillActivity(library)).map(({ skill, action }) => ({ skill, action }))
  ).toEqual([{ skill: 'alpha', action: 'removed' }])
})
