import { createHash } from 'node:crypto'
import * as fsPromises from 'node:fs/promises'
import { mkdir, writeFile, readFile, readdir, rm, symlink, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readSkillEdits, saveSkillEdits } from '../../../src/main/skills/edited-copies'
import { placeSkill, refreshSkill } from '../../../src/main/skills/placement'
import { hashSkillFolder, STAMP_FILE } from '../../../src/main/skills/content-hash'
import { classifyPlacement } from '../../../src/main/skills/placement-state'
import { readLibraryIndex, writeLibraryIndex } from '../../../src/main/skills/library-index'
import * as indexIO from '../../../src/main/skills/library-index'
import { tempRoot, skillMarkdown, seedLibrary } from '../../fixtures/skills'

vi.mock('node:fs/promises', { spy: true })

const old = skillMarkdown('s', 'Skill', 'old\n')
const edit = old.replace('old', 'edited')
let root: string, library: string, target: string, other: string
beforeEach(async () => {
  root = tempRoot('edited-copies')
  library = join(root, 'library')
  target = join(root, 'a/skills')
  other = join(root, 'b/skills')
  await seedLibrary(library, ['s'], {
    description: 'Skill',
    body: 'old\n',
    tags: ['tag'],
    addedAt: 'original'
  })
  for (const dir of [target, other]) await placeSkill(library, 's', dir)
  await writeFile(join(target, 's/SKILL.md'), edit)
})
afterEach(async () => {
  vi.restoreAllMocks()
})
it('compares every changed file, including additions, removals, links, binary and mode changes without reading link targets', async () => {
  await writeFile(join(library, 's/removed'), 'gone')
  await writeFile(join(target, 's/added'), 'new')
  await writeFile(join(library, 's/script'), 'run')
  await writeFile(join(target, 's/script'), 'run', { mode: 0o755 })
  await writeFile(join(target, 's/binary'), Buffer.from([0, 255]))
  await symlink('/outside/secret', join(target, 's/link'))
  const diff = await readSkillEdits(library, 's', target)
  expect(diff.map((file) => file.path)).toEqual([
    'SKILL.md',
    'added',
    'binary',
    'link',
    'removed',
    'script'
  ])
  expect(diff[0]).toMatchObject({ before: old, after: edit })
  expect(diff.find((file) => file.path === 'link')?.after).toContain('/outside/secret')
  expect(diff.find((file) => file.path === 'script')).toMatchObject({
    beforeMode: false,
    afterMode: true
  })
  expect(diff.some((file) => file.path === STAMP_FILE)).toBe(false)
})
it('keeping an edit leaves it untouched through later updates', async () => {
  await readSkillEdits(library, 's', target)
  await writeFile(join(library, 's/SKILL.md'), 'updated')
  expect((await refreshSkill(library, 's', [target])).edited).toEqual([join(target, 's')])
  expect(await readFile(join(target, 's/SKILL.md'), 'utf8')).toBe(edit)
})
it('replaces from library and preserves the edited folder in trash', async () => {
  await placeSkill(library, 's', target, { replace: true })
  expect(await readFile(join(target, 's/SKILL.md'), 'utf8')).toBe(old)
  const trash = join(root, 'a/.molylab-trash')
  const slots = await readdir(trash)
  expect(await readFile(join(trash, slots[0], 's/SKILL.md'), 'utf8')).toBe(edit)
})
it('saves as the library version, stamps the selected copy and refreshes all other unedited copies', async () => {
  const edited = join(root, 'c/skills')
  await placeSkill(library, 's', edited)
  await writeFile(join(edited, 's/SKILL.md'), 'keep mine')
  const result = await saveSkillEdits(library, 's', target, [target, other, edited])
  expect(result).toMatchObject({ updated: 1, edited: [join(edited, 's')], failed: [] })
  for (const dir of [library, target, other])
    expect(await readFile(join(dir, 's/SKILL.md'), 'utf8')).toBe(edit)
  const hash = await hashSkillFolder(join(library, 's'))
  expect(await classifyPlacement(target, 's', hash)).toBe('current')
  expect(await classifyPlacement(other, 's', hash)).toBe('current')
  expect((await readLibraryIndex(library)).skills.s).toMatchObject({
    hash,
    tags: ['tag'],
    addedAt: 'original'
  })
  expect(await readFile(join(edited, 's/SKILL.md'), 'utf8')).toBe('keep mine')
  const trash = join(root, '.molylab-trash')
  const slots = await readdir(trash)
  expect(await readFile(join(trash, slots[0], 's/SKILL.md'), 'utf8')).toBe(old)
  expect((await readdir(library)).some((name) => name.startsWith('.edited-'))).toBe(false)
})
it('restores the old library if the index cannot be saved', async () => {
  vi.spyOn(indexIO, 'writeLibraryIndex').mockRejectedValueOnce(new Error('disk full'))
  await expect(saveSkillEdits(library, 's', target, [other])).rejects.toThrow('disk full')
  expect(await readFile(join(library, 's/SKILL.md'), 'utf8')).toBe(old)
  expect(await readFile(join(other, 's/SKILL.md'), 'utf8')).toBe(old)
  expect(await readdir(join(root, '.molylab-trash'))).toEqual([])
})
it('rejects foreign copies, linked roots and invalid names', async () => {
  await rm(join(target, 's', STAMP_FILE))
  await expect(saveSkillEdits(library, 's', target, [])).rejects.toThrow()
  await rm(join(target, 's'), { recursive: true })
  await symlink(join(library, 's'), join(target, 's'))
  await expect(readSkillEdits(library, 's', target)).rejects.toThrow()
  await expect(readSkillEdits(library, '../s', target)).rejects.toThrow()
})
it('shows distinct binary revisions rather than an empty diff', async () => {
  await writeFile(join(library, 's/binary'), Buffer.from([0, 1]))
  await writeFile(join(target, 's/binary'), Buffer.from([0, 2]))
  const file = (await readSkillEdits(library, 's', target)).find((file) => file.path === 'binary')
  expect(file?.before).not.toBe(file?.after)
})
it('refuses to save escaping links without changing the library', async () => {
  await symlink('/outside/secret', join(target, 's/link'))
  await expect(saveSkillEdits(library, 's', target, [other])).rejects.toThrow('safely')
  expect(await readFile(join(library, 's/SKILL.md'), 'utf8')).toBe(old)
})

it('summarizes changed large files and omits unchanged large files', async () => {
  const content = Buffer.alloc(1024 * 1024 + 1, 'a')
  for (const folder of [library, target]) {
    await writeFile(join(folder, 's/unchanged'), content)
    await writeFile(join(folder, 's/changed'), content)
  }
  await writeFile(join(target, 's/changed'), Buffer.alloc(content.length, 'b'))
  await writeFile(join(target, 's/added'), content)
  const reads = vi.spyOn(fsPromises, 'readFile')
  const diff = await readSkillEdits(library, 's', target)
  expect(reads.mock.calls.some(([path]) => /\/(changed|unchanged|added)$/.test(String(path)))).toBe(
    false
  )
  expect(diff.find((file) => file.path === 'unchanged')).toBeUndefined()
  expect(diff.find((file) => file.path === 'changed')).toMatchObject({
    before: `File changed is too large to preview. ${content.length} bytes; digest: ${createHash('sha256').update(content).digest('hex')}`,
    after: `File changed is too large to preview. ${content.length} bytes; digest: ${createHash('sha256').update(Buffer.alloc(content.length, 'b')).digest('hex')}`
  })
  expect(diff.find((file) => file.path === 'added')).toMatchObject({
    before: null,
    after: expect.stringContaining(
      `File added is too large to preview. ${content.length} bytes; digest:`
    )
  })
})
it('ignores generated bytecode in both comparison and hashing', async () => {
  const hash = await hashSkillFolder(join(target, 's'))
  await mkdir(join(target, 's/__pycache__'))
  await writeFile(join(target, 's/__pycache__/cache'), 'cache')
  await writeFile(join(target, 's/cache.pyc'), 'cache')
  expect(await hashSkillFolder(join(target, 's'))).toBe(hash)
  expect((await readSkillEdits(library, 's', target)).map((file) => file.path)).toEqual([
    'SKILL.md'
  ])
})

it('names the lowercase marker in invalid edited metadata errors', async () => {
  await rename(join(target, 's/SKILL.md'), join(target, 's/skill.md'))
  await writeFile(join(target, 's/skill.md'), 'invalid metadata')
  await expect(saveSkillEdits(library, 's', target, [])).rejects.toThrow(join(target, 's/skill.md'))
  expect(await readFile(join(library, 's/SKILL.md'), 'utf8')).toBe(old)
})

it('returns no diff for a current copy and refuses to save it', async () => {
  expect(await readSkillEdits(library, 's', other)).toEqual([])
  await expect(saveSkillEdits(library, 's', other, [])).rejects.toThrow('changed')
})

it('saves an edited copy with a lowercase marker', async () => {
  await rename(join(target, 's/SKILL.md'), join(target, 's/skill.md'))
  expect(await saveSkillEdits(library, 's', target, [other])).toEqual({
    updated: 1,
    edited: [],
    failed: []
  })
  expect(await readdir(join(library, 's'))).toEqual(['skill.md'])
  expect(await readFile(join(library, 's/skill.md'), 'utf8')).toBe(edit)
})

it.each(['renamed', 'existing'])(
  'refuses a front matter rename to %s without changing any persistent files',
  async (name) => {
    await mkdir(join(library, 'existing'))
    await writeFile(join(library, 'existing/SKILL.md'), old.replace('name: s', 'name: existing'))
    const index = await readLibraryIndex(library)
    index.skills.existing = {
      ...index.skills.s,
      hash: await hashSkillFolder(join(library, 'existing'))
    }
    await writeLibraryIndex(library, index)
    await writeFile(join(target, 's/SKILL.md'), edit.replace('name: s', `name: ${name}`))
    const stamps = await Promise.all(
      [target, other].map((dir) => readFile(join(dir, 's', STAMP_FILE), 'utf8'))
    )
    const before = await readdir(library)
    const hashes = await Promise.all([library, target, other].map(hashSkillFolder))
    await expect(saveSkillEdits(library, 's', target, [target, other])).rejects.toThrow(
      `Cannot save skill "s" as a library version with the name "${name}". Keep the name "s" or add it as a new skill.`
    )
    expect(
      await Promise.all([target, other].map((dir) => readFile(join(dir, 's', STAMP_FILE), 'utf8')))
    ).toEqual(stamps)
    expect(await readLibraryIndex(library)).toEqual(index)
    expect(await readdir(library)).toEqual(before)
    expect(await Promise.all([library, target, other].map(hashSkillFolder))).toEqual(hashes)
  }
)

it('reports the original save error and recoverable trash path if rollback fails', async () => {
  const original = new Error('index interrupted')
  vi.spyOn(indexIO, 'writeLibraryIndex').mockRejectedValueOnce(original)
  const renameFile = (await vi.importActual<typeof fsPromises>('node:fs/promises')).rename
  vi.mocked(fsPromises.rename).mockImplementation(async (from, to) => {
    if (String(from).includes('.molylab-trash')) throw new Error('rollback interrupted')
    return renameFile(from, to)
  })
  const error = await saveSkillEdits(library, 's', target, []).catch((error: unknown) => error)
  expect(error).toMatchObject({
    cause: original,
    message: expect.stringContaining('index interrupted')
  })
  expect(error).toMatchObject({
    message: expect.stringContaining('previous copy could not be put back')
  })
  const trash = join(root, '.molylab-trash')
  const slots = await readdir(trash)
  const previous = join(trash, slots[0], 's')
  expect(error).toMatchObject({ message: expect.stringContaining(previous) })
  expect(await readFile(join(previous, 'SKILL.md'), 'utf8')).toBe(old)
})
