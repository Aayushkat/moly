import {
  mkdir,
  writeFile,
  readFile,
  readdir,
  rm,
  symlink,
  readlink,
  lstat,
  chmod
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as contentHash from '../../../src/main/skills/content-hash'
import * as atomicWrite from '../../../src/main/atomic-write'
import * as fsSafe from '../../../src/main/config/fs-safe'
import { placeSkill, removeSkill, refreshSkill, trash } from '../../../src/main/skills/placement'
import { readSkillEdits, saveSkillEdits } from '../../../src/main/skills/edited-copies'
import { writeLibraryIndex } from '../../../src/main/skills/library-index'
import { classifyPlacement } from '../../../src/main/skills/placement-state'
import { hashSkillFolder, STAMP_FILE } from '../../../src/main/skills/content-hash'
import { tempRoot, skillMarkdown } from '../../fixtures/skills'
import { onMac } from '../../fixtures/platform'

let root: string
let library: string
let target: string
beforeEach(async () => {
  root = tempRoot('placement')
  library = join(root, 'library')
  target = join(root, 'target', 'skills')
  await mkdir(join(library, 's'), { recursive: true })
  await writeFile(join(library, 's', 'SKILL.md'), 'one')
})
afterEach(async () => {
  vi.restoreAllMocks()
  async function writable(dir: string): Promise<void> {
    await chmod(dir, 0o700)
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) await writable(join(dir, entry.name))
    }
  }
  await writable(root)
})

it('stages a complete copy, stamps it last and leaves no staging folder', async () => {
  expect(await placeSkill(library, 's', target)).toMatchObject({ state: 'current', skipped: [] })
  expect(await classifyPlacement(target, 's', await hashSkillFolder(join(library, 's')))).toBe(
    'current'
  )
  expect(await readdir(target)).toEqual(['s'])
  expect(JSON.parse(await readFile(join(target, 's', STAMP_FILE), 'utf8'))).toHaveProperty(
    'name',
    's'
  )
})

it.runIf(onMac)(
  'keeps internal links and reports escaping links, stamping the actual copy',
  async () => {
    await symlink('./SKILL.md', join(library, 's', 'inside'))
    await symlink(root, join(library, 's', 'outside'))
    expect(await placeSkill(library, 's', target)).toMatchObject({
      state: 'current',
      skipped: ['outside']
    })
    expect(await readlink(join(target, 's', 'inside'))).toBe('SKILL.md')
    expect(await classifyPlacement(target, 's', await hashSkillFolder(join(library, 's')))).toBe(
      'current'
    )
    expect(await refreshSkill(library, 's', [target])).toEqual({
      updated: 0,
      edited: [],
      failed: []
    })
    await expect(lstat(join(root, 'target', '.molylab-trash'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
  }
)

it('trashes old folders for removal, replacement and refresh', async () => {
  await placeSkill(library, 's', target)
  await writeFile(join(target, 's/SKILL.md'), 'edited')
  await placeSkill(library, 's', target, { replace: true })
  await writeFile(join(library, 's', 'SKILL.md'), 'two')
  await refreshSkill(library, 's', [target])
  await removeSkill('s', target)
  const trash = join(root, 'target', '.molylab-trash')
  const times = await readdir(trash)
  expect(times).toHaveLength(3)
  for (const time of times)
    expect(await readFile(join(trash, time, 's', 'SKILL.md'), 'utf8')).toMatch(/one|two|edited/)
})

it.each(['foreign', 'edited'] as const)(
  'requires replace for %s and returns its path',
  async (state) => {
    if (state === 'edited') await placeSkill(library, 's', target)
    else await mkdir(join(target, 's'), { recursive: true })
    await writeFile(join(target, 's', 'SKILL.md'), 'mine')
    expect(await placeSkill(library, 's', target)).toMatchObject({ state, path: join(target, 's') })
    expect(await removeSkill('s', target)).toMatchObject({ state })
    expect(await readFile(join(target, 's', 'SKILL.md'), 'utf8')).toBe('mine')
    expect(await placeSkill(library, 's', target, { replace: true })).toMatchObject({
      state: 'current'
    })
  }
)

it('refreshes only outdated placements and leaves current, edited, foreign and absent alone', async () => {
  const dirs = [
    target,
    join(root, 'b/skills'),
    join(root, 'c/skills'),
    join(root, 'd/skills'),
    join(root, 'e/skills')
  ]
  for (const dir of dirs.slice(0, 3)) await placeSkill(library, 's', dir)
  await writeFile(join(dirs[2], 's/SKILL.md'), 'edited')
  await mkdir(join(dirs[3], 's'), { recursive: true })
  const result = await refreshSkill(library, 's', dirs)
  expect(result.updated).toBe(0)
  expect(result.edited).toEqual([join(dirs[2], 's')])
  expect(await readdir(join(dirs[3], 's'))).toEqual([])
  await expect(lstat(join(dirs[4], 's'))).rejects.toMatchObject({ code: 'ENOENT' })
  await writeFile(join(library, 's/SKILL.md'), 'new')
  const refreshed = await refreshSkill(library, 's', dirs)
  expect(refreshed.updated).toBe(2)
  expect(refreshed.edited).toEqual([join(dirs[2], 's')])
  expect(await readdir(join(dirs[3], 's'))).toEqual([])
  await expect(lstat(join(dirs[4], 's'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(join(dirs[2], 's/SKILL.md'), 'utf8')).toBe('edited')
})

it('a failed copy leaves the destination absent', async () => {
  await expect(placeSkill(library, 'missing', target)).rejects.toThrow()
  await expect(readFile(join(target, 'missing', STAMP_FILE))).rejects.toThrow()
})

it('trashes an unchanged stamped placement without a library copy', async () => {
  await placeSkill(library, 's', target)
  await rm(join(library, 's'), { recursive: true })
  expect(await removeSkill('s', target)).toMatchObject({ state: 'absent' })
  await expect(lstat(join(target, 's'))).rejects.toMatchObject({ code: 'ENOENT' })
  const trash = join(root, 'target/.molylab-trash')
  const slots = await readdir(trash)
  expect(slots).toHaveLength(1)
  expect(await readFile(join(trash, slots[0], 's/SKILL.md'), 'utf8')).toBe('one')
})

it('keeps an edited stamped placement without a library copy', async () => {
  await placeSkill(library, 's', target)
  await writeFile(join(target, 's/SKILL.md'), 'mine')
  await rm(join(library, 's'), { recursive: true })
  expect(await removeSkill('s', target)).toMatchObject({ state: 'edited' })
  expect(await readFile(join(target, 's/SKILL.md'), 'utf8')).toBe('mine')
})

it('keeps a foreign folder without a library copy', async () => {
  await mkdir(join(target, 's'), { recursive: true })
  await writeFile(join(target, 's/SKILL.md'), 'mine')
  await rm(join(library, 's'), { recursive: true })
  expect(await removeSkill('s', target)).toMatchObject({ state: 'foreign' })
  expect(await readFile(join(target, 's/SKILL.md'), 'utf8')).toBe('mine')
})

it('returns absent for a missing placement without a library copy', async () => {
  await rm(join(library, 's'), { recursive: true })
  expect(await removeSkill('s', target)).toMatchObject({ state: 'absent' })
  await expect(lstat(join(target, 's'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('names a missing library skill on refresh and leaves every placement untouched', async () => {
  const other = join(root, 'other/skills')
  for (const dir of [target, other]) await placeSkill(library, 's', dir)
  await writeFile(join(other, 's/SKILL.md'), 'edited')
  const stamps = await Promise.all(
    [target, other].map((dir) => readFile(join(dir, 's', STAMP_FILE), 'utf8'))
  )
  await rm(join(library, 's'), { recursive: true })
  await expect(refreshSkill(library, 's', [target, other])).rejects.toThrow(
    'The skill "s" is no longer in the library.'
  )
  expect(await readFile(join(target, 's/SKILL.md'), 'utf8')).toBe('one')
  expect(await readFile(join(other, 's/SKILL.md'), 'utf8')).toBe('edited')
  expect(
    await Promise.all([target, other].map((dir) => readFile(join(dir, 's', STAMP_FILE), 'utf8')))
  ).toEqual(stamps)
  await expect(lstat(join(root, 'target/.molylab-trash'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it.runIf(onMac)(
  'places read-only source folders as owner-writable copies without changing their hash',
  async () => {
    const source = join(library, 's')
    await mkdir(join(source, 'nested'))
    await writeFile(join(source, 'nested/script'), 'script', { mode: 0o555 })
    await chmod(join(source, 'nested'), 0o555)
    await chmod(source, 0o555)
    const hash = await hashSkillFolder(source)
    expect(await placeSkill(library, 's', target)).toMatchObject({ state: 'current' })
    for (const dir of ['', 'nested']) {
      expect((await lstat(join(target, 's', dir))).mode & 0o700).toBe(0o700)
      expect((await lstat(join(source, dir))).mode & 0o777).toBe(0o555)
    }
    expect(await hashSkillFolder(join(target, 's'))).toBe(hash)
    expect(await classifyPlacement(target, 's', hash)).toBe('current')
    expect(await readdir(join(root, 'target/.molylab-staging'))).toEqual([])
  }
)

it('cleans a partially copied read-only staging tree and preserves the copy failure', async () => {
  await placeSkill(library, 's', target)
  await mkdir(join(library, 's/nested'))
  await writeFile(join(library, 's/nested/file'), 'partial')
  await chmod(join(library, 's/nested'), 0o555)
  const copy = fsSafe.cpTree
  vi.spyOn(fsSafe, 'cpTree').mockImplementationOnce(async (source, staging) => {
    await copy(source, staging)
    await chmod(staging, 0o555)
    throw new Error('copy interrupted')
  })
  await expect(placeSkill(library, 's', target)).rejects.toMatchObject({
    cause: { message: 'copy interrupted' }
  })
  expect(await readdir(join(root, 'target/.molylab-staging'))).toEqual([])
  expect(await readFile(join(target, 's/SKILL.md'), 'utf8')).toBe('one')
})

it('moves an edited nested orphan to trash only after confirmation', async () => {
  const folder = join(target, 'group/custom')
  await mkdir(dirname(folder), { recursive: true })
  await placeSkill(library, 's', target, { destination: folder })
  await writeFile(join(folder, 'SKILL.md'), 'my edit')
  await rm(join(library, 's'), { recursive: true })
  expect(await removeSkill('s', target)).toMatchObject({ state: 'edited' })
  expect(await removeSkill('s', target, true)).toMatchObject({ state: 'absent', path: folder })
  await expect(lstat(folder)).rejects.toMatchObject({ code: 'ENOENT' })
  const trash = join(root, 'target/.molylab-trash')
  const slots = await readdir(trash)
  expect(await readFile(join(trash, slots[0], 'custom/SKILL.md'), 'utf8')).toBe('my edit')
})

it('classifies matching edits as current after saving another copy and restamps on refresh', async () => {
  const original = skillMarkdown('s', 'Skill', 'old')
  const edited = original.replace('old', 'edited')
  await writeFile(join(library, 's/SKILL.md'), original)
  await writeLibraryIndex(library, {
    version: 1,
    skills: {
      s: {
        hash: await hashSkillFolder(join(library, 's')),
        source: { kind: 'folder', path: '/source' },
        tags: [],
        addedAt: 'today'
      }
    }
  })
  const other = join(root, 'other/skills')
  for (const dir of [target, other]) {
    await placeSkill(library, 's', dir)
    await writeFile(join(dir, 's/SKILL.md'), edited)
  }
  await saveSkillEdits(library, 's', target, [])
  const hash = await hashSkillFolder(join(library, 's'))
  expect(await classifyPlacement(other, 's', hash)).toBe('current')
  expect(await readSkillEdits(library, 's', other)).toEqual([])
  expect(await refreshSkill(library, 's', [other])).toEqual({ updated: 0, edited: [], failed: [] })
  expect(JSON.parse(await readFile(join(other, 's', STAMP_FILE), 'utf8'))).toEqual({
    name: 's',
    libraryHash: hash,
    contentHash: hash
  })
  expect(await readSkillEdits(library, 's', other)).toEqual([])
})

it.each(['no front matter', '---\nname: [\n---', '---\nname: s\n---'])(
  'names the edited copy when saving invalid metadata: %s',
  async (content) => {
    await placeSkill(library, 's', target)
    await writeLibraryIndex(library, {
      version: 1,
      skills: {
        s: {
          hash: await hashSkillFolder(join(library, 's')),
          source: { kind: 'folder', path: '/source' },
          tags: [],
          addedAt: 'today'
        }
      }
    })
    await writeFile(join(target, 's/SKILL.md'), content)
    await expect(saveSkillEdits(library, 's', target, [])).rejects.toThrow(
      join(target, 's/SKILL.md')
    )
    expect((await readdir(library)).some((name) => name.startsWith('.edited-'))).toBe(false)
    expect(await readFile(join(library, 's/SKILL.md'), 'utf8')).toBe('one')
  }
)

it('preserves an edited copy when discard is requested and the library still exists', async () => {
  await placeSkill(library, 's', target)
  await writeFile(join(target, 's/SKILL.md'), 'mine')
  expect(await removeSkill('s', target, true, library)).toMatchObject({ state: 'edited' })
  expect(await readFile(join(target, 's/SKILL.md'), 'utf8')).toBe('mine')
  await expect(lstat(join(root, 'target/.molylab-trash'))).rejects.toMatchObject({ code: 'ENOENT' })
  await rm(join(library, 's'), { recursive: true })
  expect(await removeSkill('s', target, true, library)).toMatchObject({ state: 'absent' })
})

it('does not rewrite a matching stamp or hash a current copy twice on refresh', async () => {
  await placeSkill(library, 's', target)
  const hash = vi.spyOn(contentHash, 'hashSkillFolder')
  const write = vi.spyOn(atomicWrite, 'writeAtomically')
  expect(await refreshSkill(library, 's', [target])).toEqual({ updated: 0, edited: [], failed: [] })
  expect(hash.mock.calls.filter(([folder]) => folder === join(target, 's'))).toHaveLength(1)
  expect(write).not.toHaveBeenCalled()
})

it('removes the empty trash slot when a move fails', async () => {
  const missing = join(target, 'missing')
  await expect(trash(missing, target)).rejects.toThrow(missing)
  expect(await readdir(join(root, 'target', '.molylab-trash'))).toEqual([])
})

it('refreshes a nested stamped copy at its original path', async () => {
  const folder = join(target, 'group/custom')
  await mkdir(dirname(folder), { recursive: true })
  await placeSkill(library, 's', target, { destination: folder })
  await writeFile(join(library, 's/SKILL.md'), 'updated')
  expect(await refreshSkill(library, 's', [target])).toEqual({
    updated: 1,
    edited: [],
    failed: []
  })
  expect(await readFile(join(folder, 'SKILL.md'), 'utf8')).toBe('updated')
  expect(await classifyPlacement(target, 's', await hashSkillFolder(join(library, 's')))).toBe(
    'current'
  )
  await expect(lstat(join(target, 's'))).rejects.toMatchObject({ code: 'ENOENT' })
})
