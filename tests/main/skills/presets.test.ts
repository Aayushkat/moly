import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { readLibraryIndex, writeLibraryIndex } from '../../../src/main/skills/library-index'
import {
  savePreset,
  deletePreset,
  reorderPresets,
  applyPreset,
  setSkillPlacements
} from '../../../src/main/skills/presets'
import { hashSkillFolder } from '../../../src/main/skills/content-hash'
import { placeSkill } from '../../../src/main/skills/placement'
import { seedLibrary, skillMarkdown, tempRoot } from '../../fixtures/skills'

let root: string
let library: string
let targets: string[]
beforeEach(async () => {
  root = tempRoot('moly-presets')
  library = join(root, 'library')
  targets = [join(root, 'claude', 'skills'), join(root, 'codex', 'skills')]
  await seedLibrary(library, ['alpha', 'beta'], { hash: '', addedAt: '' })
})
it('persists selected skills, renames, edits, reorders and deletes without changing placements', async () => {
  await savePreset(library, { id: 'review', name: 'Review', skills: ['alpha', 'alpha'] })
  await savePreset(library, { id: 'build', name: 'Build', skills: ['beta'] })
  await applyPreset(library, 'review', targets, true)
  await savePreset(library, { id: 'review', name: 'Quality', skills: ['beta'] })
  await reorderPresets(library, ['build', 'review'])
  expect((await readLibraryIndex(library)).presets).toEqual([
    { id: 'build', name: 'Build', skills: ['beta'] },
    { id: 'review', name: 'Quality', skills: ['beta'] }
  ])
  await deletePreset(library, 'review')
  expect((await readLibraryIndex(library)).presets?.map((p) => p.id)).toEqual(['build'])
  expect(await readFile(join(targets[0], 'alpha', 'SKILL.md'), 'utf8')).toBe(skillMarkdown('alpha'))
  await expect(readFile(join(targets[0], 'beta', 'SKILL.md'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
})
it('applies to selected vendors, counts foreign copies and keeps edits when turning off', async () => {
  await savePreset(library, { id: 'review', name: 'Review', skills: ['alpha', 'beta'] })
  await mkdir(join(targets[0], 'beta'), { recursive: true })
  await writeFile(join(targets[0], 'beta', 'SKILL.md'), 'foreign')
  expect(await applyPreset(library, 'review', [targets[0]], true)).toMatchObject({
    changed: 1,
    skipped: 1,
    kept: 0,
    failed: []
  })
  await expect(readFile(join(targets[1], 'alpha', 'SKILL.md'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
  await placeSkill(library, 'alpha', targets[1])
  await writeFile(join(targets[1], 'alpha', 'SKILL.md'), 'edited')
  expect(await applyPreset(library, 'review', targets, false)).toMatchObject({
    changed: 1,
    skipped: 1,
    kept: 1,
    failed: []
  })
  expect(await readFile(join(targets[1], 'alpha', 'SKILL.md'), 'utf8')).toBe('edited')
  expect(await readFile(join(targets[0], 'beta', 'SKILL.md'), 'utf8')).toBe('foreign')
})
it('rejects invalid selections and reorder lists without altering the index', async () => {
  await expect(savePreset(library, { id: 'a', name: ' ', skills: [] })).rejects.toThrow()
  await expect(savePreset(library, { id: 'a', name: 'A', skills: ['../escape'] })).rejects.toThrow()
  await savePreset(library, { id: 'a', name: 'A', skills: [] })
  await expect(reorderPresets(library, ['a', 'a'])).rejects.toThrow(
    'The preset list changed. Reload and try again.'
  )
  await expect(applyPreset(library, 'missing', targets, true)).rejects.toThrow()
  expect((await readLibraryIndex(library)).presets).toHaveLength(1)
})
it('reports per-copy failures and continues the batch', async () => {
  await savePreset(library, { id: 'a', name: 'A', skills: ['alpha'] })
  const blocked = join(root, 'blocked')
  await writeFile(blocked, 'file')
  const result = await applyPreset(library, 'a', [join(blocked, 'skills'), targets[1]], true)
  expect(result.failed).toHaveLength(1)
  expect(result.changed).toBe(1)
})
it('turns on every listed skill on every target, skipping foreign copies and reporting each failure', async () => {
  const blocked = join(root, 'blocked')
  await writeFile(blocked, 'file')
  await mkdir(join(targets[0], 'beta'), { recursive: true })
  await writeFile(join(targets[0], 'beta', 'SKILL.md'), 'foreign')
  const dirs = [targets[0], join(blocked, 'skills'), targets[1]]
  const result = await setSkillPlacements(library, ['alpha', 'beta'], dirs, true)
  expect(result).toMatchObject({ changed: 3, skipped: 1, kept: 0 })
  expect(result.failed.map((failure) => failure.path)).toEqual([
    join(blocked, 'skills', 'alpha'),
    join(blocked, 'skills', 'beta')
  ])
  expect(await readFile(join(targets[1], 'beta', 'SKILL.md'), 'utf8')).toBe(skillMarkdown('beta'))
  expect(await readFile(join(targets[0], 'beta', 'SKILL.md'), 'utf8')).toBe('foreign')
})
it('accepts old indexes and refuses malformed or duplicate preset records', async () => {
  expect((await readLibraryIndex(library)).presets).toBeUndefined()
  const index = await readLibraryIndex(library)
  for (const presets of [
    [{ id: 'a', name: 'A', skills: [42] }],
    [
      { id: 'a', name: 'A', skills: [] },
      { id: 'a', name: 'B', skills: [] }
    ]
  ]) {
    await writeFile(join(library, '.library.json'), JSON.stringify({ ...index, presets }))
    await expect(readLibraryIndex(library)).rejects.toThrow('library')
  }
})

it('forgets update state for each changed copy when applying and turning off', async () => {
  await savePreset(library, { id: 'review', name: 'Review', skills: ['alpha', 'beta'] })
  await mkdir(join(targets[0], 'beta'), { recursive: true })
  await writeFile(join(targets[0], 'beta', 'SKILL.md'), 'foreign')
  const forget = vi.fn()
  await applyPreset(library, 'review', [targets[0]], true, { forget })
  expect(forget.mock.calls).toEqual([['alpha']])
  forget.mockClear()
  await applyPreset(library, 'review', [targets[0]], false, { forget })
  expect(forget.mock.calls).toEqual([['alpha']])
})

it('turns off a copy matching the library despite a stale stamp', async () => {
  await savePreset(library, { id: 'review', name: 'Review', skills: ['alpha'] })
  await placeSkill(library, 'alpha', targets[0])
  for (const folder of [library, targets[0]])
    await writeFile(join(folder, 'alpha/SKILL.md'), 'same edit')
  const index = await readLibraryIndex(library)
  index.skills.alpha.hash = await hashSkillFolder(join(library, 'alpha'))
  await writeLibraryIndex(library, index)
  expect(await applyPreset(library, 'review', [targets[0]], false)).toEqual({
    changed: 1,
    skipped: 0,
    kept: 0,
    failed: []
  })
  await expect(readFile(join(targets[0], 'alpha/SKILL.md'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
})

it.each([
  { name: 'Quality', skills: ['alpha', 'gone', 'alpha'], expected: ['alpha'] },
  { name: 'Review', skills: ['alpha', 'gone', 'beta'], expected: ['alpha', 'beta'] },
  { name: 'Review', skills: [], expected: [] },
  { name: 'Review', skills: ['gone'], expected: [] }
])('saves edits and drops missing skills: $name $skills', async ({ name, skills, expected }) => {
  const index = await readLibraryIndex(library)
  index.presets = [{ id: 'review', name: 'Review', skills: ['alpha', 'gone'] }]
  await writeLibraryIndex(library, index)
  await savePreset(library, { id: 'review', name, skills })
  expect((await readLibraryIndex(library)).presets).toEqual([
    { id: 'review', name, skills: expected }
  ])
})
it.each(['Review', 'review', '  REVIEW  '])(
  'rejects duplicate names on create and rename: %s',
  async (name) => {
    await savePreset(library, { id: 'review', name: ' Review ', skills: ['alpha'] })
    await savePreset(library, { id: 'build', name: 'Build', skills: ['beta'] })
    const before = await readLibraryIndex(library)
    for (const id of ['new', 'build']) {
      await expect(savePreset(library, { id, name, skills: [] })).rejects.toThrow(
        'A preset with this name already exists.'
      )
      expect(await readLibraryIndex(library)).toEqual(before)
    }
    await savePreset(library, { id: 'review', name, skills: ['alpha'] })
    expect((await readLibraryIndex(library)).presets?.[0].name).toBe(name.trim())
  }
)
