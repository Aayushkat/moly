import { lstat, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import * as fsSafe from '../../src/main/config/fs-safe'
import { adoptSkill, replaceForeignSkill } from '../../src/main/skills/adopt'
import { removeSkill, refreshSkill } from '../../src/main/skills/placement'
import { readLibraryIndex } from '../../src/main/skills/library-index'
import * as libraryIndex from '../../src/main/skills/library-index'
import { classifyPlacement } from '../../src/main/skills/placement-state'
import { readSkillEdits, saveSkillEdits } from '../../src/main/skills/edited-copies'
import { skillUpdates } from '../../src/main/skills/updates'
import { STAMP_FILE } from '../../src/main/skills/content-hash'
import { tempRoot, writeSkill } from '../fixtures/skills'

let root: string
async function setup(): Promise<{ library: string; targets: string[] }> {
  root = tempRoot('skill-adopt')
  return {
    library: join(root, 'library'),
    targets: ['claude', 'codex', 'project'].map((p) => join(root, p, 'skills'))
  }
}
async function skill(target: string, content = 'Original', folder = 'alpha'): Promise<string> {
  const path = join(target, folder)
  await writeSkill(path, 'alpha', 'Review', content)
  return path
}
afterEach(async () => {
  vi.restoreAllMocks()
})
it('copies a foreign skill once, records its adopted origin and stamps every identical copy in place', async () => {
  const { library, targets } = await setup()
  const originals = await Promise.all(targets.map((target) => skill(target)))
  const inodes = await Promise.all(originals.map((path) => lstat(path)))
  const result = await adoptSkill(
    library,
    targets[0],
    'alpha',
    targets,
    () => [],
    () => undefined,
    () => 'claude'
  )
  expect(result).toMatchObject({
    kind: 'adopted',
    name: 'alpha',
    placements: originals,
    different: [],
    skipped: []
  })
  const entry = (await readLibraryIndex(library)).skills.alpha
  expect(entry.source).toEqual({ kind: 'adopted', path: originals[0] })
  expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toContain('Original')
  for (const [i, path] of originals.entries()) {
    expect((await lstat(path)).ino).toBe(inodes[i].ino)
    expect(await classifyPlacement(dirname(path), basename(path), entry.hash)).toBe('current')
  }
})
it('leaves different content untouched and lists its path after adopting', async () => {
  const { library, targets } = await setup()
  await skill(targets[0])
  const different = await skill(targets[1], 'Different')
  const result = await adoptSkill(
    library,
    targets[0],
    'alpha',
    targets,
    () => [],
    () => undefined,
    () => 'claude'
  )
  expect(result).toMatchObject({ kind: 'adopted', different: [different] })
  expect(await readFile(join(different, 'SKILL.md'), 'utf8')).toContain('Different')
  await expect(lstat(join(different, STAMP_FILE))).rejects.toMatchObject({ code: 'ENOENT' })
})
it('records the adopted source even if saving stamped placements fails', async () => {
  const { library, targets } = await setup()
  const original = await skill(targets[0])
  const write = libraryIndex.writeLibraryIndex
  const writeIndex = vi.spyOn(libraryIndex, 'writeLibraryIndex')
  writeIndex.mockImplementationOnce(write)
  writeIndex.mockRejectedValueOnce(new Error('write blocked'))
  await expect(
    adoptSkill(
      library,
      targets[0],
      'alpha',
      targets,
      () => [],
      () => undefined,
      () => 'claude'
    )
  ).rejects.toThrow('write blocked')
  expect(writeIndex).toHaveBeenCalledTimes(2)
  expect((await readLibraryIndex(library)).skills.alpha.source).toEqual({
    kind: 'adopted',
    path: original
  })
})
it('returns the existing-library replace decision without changing either copy', async () => {
  const { library, targets } = await setup()
  await skill(targets[0])
  await skill(targets[1], 'Other')
  await adoptSkill(
    library,
    targets[0],
    'alpha',
    targets,
    () => [],
    () => undefined,
    () => 'claude'
  )
  expect(
    await adoptSkill(
      library,
      targets[1],
      'alpha',
      targets,
      () => [],
      () => undefined,
      () => 'claude'
    )
  ).toEqual({
    kind: 'exists',
    name: 'alpha'
  })
  expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toContain('Original')
  await expect(lstat(join(targets[1], 'alpha', STAMP_FILE))).rejects.toMatchObject({
    code: 'ENOENT'
  })
})
it('adopts nested matching skills by their discovered relative key', async () => {
  const { library, targets } = await setup()
  const nested = await skill(targets[0], 'Original', 'group/alpha')
  await skill(targets[1])
  expect(
    await adoptSkill(
      library,
      targets[0],
      'group/alpha',
      targets,
      () => [],
      () => undefined,
      () => 'claude'
    )
  ).toMatchObject({
    kind: 'adopted',
    placements: [nested, join(targets[1], 'alpha')]
  })
})
it('refuses undiscovered paths and foreign links without touching their destination', async () => {
  const { library, targets } = await setup()
  const outside = await skill(root)
  await mkdir(targets[0], { recursive: true })
  await symlink(outside, join(targets[0], 'alpha'))
  for (const key of ['alpha', '../alpha', outside])
    await expect(
      adoptSkill(
        library,
        targets[0],
        key,
        targets,
        () => [],
        () => undefined,
        () => 'claude'
      )
    ).rejects.toThrow()
  await expect(lstat(join(outside, STAMP_FILE))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('keeps adopted nested copies current, refreshable and removable at their original path', async () => {
  const { library, targets } = await setup()
  const nested = await skill(targets[0], 'Original', 'group/alpha')
  await adoptSkill(
    library,
    targets[0],
    'group/alpha',
    targets,
    () => [],
    () => undefined,
    () => 'claude'
  )
  const entry = (await readLibraryIndex(library)).skills.alpha
  expect(await classifyPlacement(targets[0], 'alpha', entry.hash)).toBe('current')
  await writeFile(join(library, 'alpha/SKILL.md'), 'Updated library')
  expect(await refreshSkill(library, 'alpha', targets)).toMatchObject({ updated: 1, failed: [] })
  expect(await readFile(join(nested, 'SKILL.md'), 'utf8')).toBe('Updated library')
  expect(await removeSkill('alpha', targets[0])).toMatchObject({ state: 'absent', path: nested })
})
it('names a copy whose stamp cannot be written and still manages the other copies', async () => {
  const { library, targets } = await setup()
  const original = await skill(targets[0])
  const broken = await skill(targets[1])
  await mkdir(join(broken, STAMP_FILE))
  const result = await adoptSkill(
    library,
    targets[0],
    'alpha',
    targets,
    () => [],
    () => undefined,
    () => 'claude'
  )
  expect(result).toMatchObject({
    kind: 'adopted',
    placements: [original],
    failed: [{ path: broken, message: expect.any(String) }]
  })
})

it('replaces the selected nested foreign copy only after the existing-library decision', async () => {
  const { library, targets } = await setup()
  await skill(targets[0])
  const nested = await skill(targets[1], 'Different', 'group/custom-folder')
  await adoptSkill(
    library,
    targets[0],
    'alpha',
    targets,
    () => [],
    () => undefined,
    () => 'claude'
  )
  expect(
    await adoptSkill(
      library,
      targets[1],
      'group/custom-folder',
      targets,
      () => [],
      () => undefined,
      () => 'claude'
    )
  ).toEqual({
    kind: 'exists',
    name: 'alpha'
  })
  expect(
    await replaceForeignSkill(
      library,
      targets[1],
      'group/custom-folder',
      () => undefined,
      'claude',
      []
    )
  ).toMatchObject({
    state: 'current',
    path: nested
  })
  expect(await readFile(join(nested, 'SKILL.md'), 'utf8')).toContain('Original')
  await expect(lstat(join(targets[1], 'alpha'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('compares and saves edits made in an adopted nested placement', async () => {
  const { library, targets } = await setup()
  const nested = await skill(targets[0], 'Original', 'group/custom-folder')
  await skill(targets[1])
  await adoptSkill(
    library,
    targets[0],
    'group/custom-folder',
    targets,
    () => [],
    () => undefined,
    () => 'claude'
  )
  await writeFile(join(nested, 'notes.txt'), 'New notes')
  expect(await readSkillEdits(library, 'alpha', targets[0])).toEqual([
    { path: 'notes.txt', before: null, after: 'New notes', beforeMode: false, afterMode: false }
  ])
  expect(await saveSkillEdits(library, 'alpha', targets[0], targets)).toMatchObject({
    updated: 1,
    edited: [],
    failed: []
  })
  expect(await readFile(join(library, 'alpha/notes.txt'), 'utf8')).toBe('New notes')
})

it('does not stamp a group if the source changed while it was being copied', async () => {
  const { library, targets } = await setup()
  const original = await skill(targets[0])
  const other = await skill(targets[1])
  const copy = fsSafe.cpTree
  vi.spyOn(fsSafe, 'cpTree').mockImplementationOnce(async (...args) => {
    await writeFile(join(original, 'notes.txt'), 'Changed during adoption')
    return copy(...args)
  })
  const result = await adoptSkill(
    library,
    targets[0],
    'alpha',
    targets,
    () => [],
    () => undefined,
    () => 'claude'
  )
  expect(result).toMatchObject({
    kind: 'adopted',
    placements: [],
    failed: [
      { path: original, message: expect.stringContaining('changed') },
      { path: other, message: expect.stringContaining('changed') }
    ]
  })
  await expect(lstat(join(other, STAMP_FILE))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('stamps only the direct copy when a target also has an identical nested copy', async () => {
  const { library, targets } = await setup()
  const nested = await skill(targets[0], 'Original', 'group/alpha')
  const direct = await skill(targets[0])
  const result = await adoptSkill(
    library,
    targets[0],
    'group/alpha',
    targets,
    () => [],
    () => undefined,
    () => 'claude'
  )
  expect(result).toMatchObject({
    kind: 'adopted',
    placements: [direct],
    different: [nested],
    failed: []
  })
  await expect(lstat(join(nested, STAMP_FILE))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(
    await classifyPlacement(
      targets[0],
      'alpha',
      (await readLibraryIndex(library)).skills.alpha.hash
    )
  ).toBe('current')
})

it('stamps the first matching nested copy when the target has no direct copy', async () => {
  const { library, targets } = await setup()
  const first = await skill(targets[0], 'Original', 'a/alpha')
  const second = await skill(targets[0], 'Original', 'b/alpha')
  expect(
    await adoptSkill(
      library,
      targets[0],
      'b/alpha',
      targets,
      () => [],
      () => undefined,
      () => 'claude'
    )
  ).toMatchObject({
    placements: [first],
    different: [second],
    failed: []
  })
  await expect(lstat(join(second, STAMP_FILE))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('records only successfully stamped placements immediately, including nested copies', async () => {
  const { library, targets } = await setup()
  await skill(targets[0], 'Original', 'group/alpha')
  const broken = await skill(targets[1])
  await mkdir(join(broken, STAMP_FILE))
  await skill(targets[2])
  await adoptSkill(
    library,
    targets[0],
    'group/alpha',
    targets,
    () => [],
    () => undefined,
    () => 'claude'
  )
  expect((await readLibraryIndex(library)).skills.alpha.placements).toEqual([
    targets[0],
    targets[2]
  ])
})

it.each(['notify', 'auto'] as const)(
  'skips adopted origins in %s mode and keeps copy edits for a decision',
  async (mode) => {
    const { library, targets } = await setup()
    await skill(targets[0])
    await skill(targets[1])
    await adoptSkill(
      library,
      targets[0],
      'alpha',
      targets,
      () => [],
      () => undefined,
      () => 'claude'
    )
    const updates = skillUpdates(
      library,
      () => targets,
      async () => ({}),
      () => {}
    )
    await updates.setSkillUpdateMode(mode)
    await writeFile(join(targets[0], 'alpha/notes.txt'), 'Hand edit')
    expect(await updates.checkSkillUpdates()).toMatchObject({
      updates: [],
      errors: [],
      autoUpdated: []
    })
    const entry = (await readLibraryIndex(library)).skills.alpha
    expect(await classifyPlacement(targets[0], 'alpha', entry.hash)).toBe('edited')
    expect(await readSkillEdits(library, 'alpha', targets[0])).toEqual([
      { path: 'notes.txt', before: null, after: 'Hand edit', beforeMode: false, afterMode: false }
    ])
    await expect(readFile(join(library, 'alpha/notes.txt'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    await removeSkill('alpha', targets[0])
    expect(await updates.checkSkillUpdates()).toMatchObject({ updates: [], errors: [] })
  }
)
