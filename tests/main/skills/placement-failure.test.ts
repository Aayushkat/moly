import { lstat, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { placeSkill, SkillTargetUnavailable } from '../../../src/main/skills/placement'
import { skillImportFailure } from '../../../src/main/skills/import-skills'
import { fileFailed } from '../../../src/main/errno'
import { cpTree } from '../../../src/main/config/fs-safe'
import { classifyPlacement } from '../../../src/main/skills/placement-state'
import { hashSkillFolder, STAMP_FILE } from '../../../src/main/skills/content-hash'
import { tempRoot } from '../../fixtures/skills'

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return {
    ...actual,
    lstat: vi.fn(actual.lstat),
    mkdir: vi.fn(actual.mkdir),
    writeFile: vi.fn(actual.writeFile),
    rename: vi.fn(actual.rename)
  }
})
vi.mock('../../../src/main/config/fs-safe', async (original) => {
  const actual = await original<typeof import('../../../src/main/config/fs-safe')>()
  return { ...actual, cpTree: vi.fn(actual.cpTree) }
})
let root: string
let library: string
let target: string
beforeEach(async () => {
  root = tempRoot('placement-fail')
  library = join(root, 'library')
  target = join(root, 'skills')
  await mkdir(join(library, 's'), { recursive: true })
  await writeFile(join(library, 's/SKILL.md'), 'one')
})
afterEach(async () => {
  vi.mocked(writeFile).mockReset()
  vi.mocked(rename).mockReset()
})

async function expectNoStaging(): Promise<void> {
  expect(await readdir(join(root, '.molylab-staging'))).toEqual([])
}

it('keeps the old placement intact when a staged copy fails, with no stamp on partial data', async () => {
  await placeSkill(library, 's', target)
  await writeFile(join(library, 's/SKILL.md'), 'two')
  vi.mocked(cpTree).mockImplementationOnce(async (_source, staging) => {
    expect(staging).not.toBe(join(target, 's'))
    expect(dirname(staging)).toBe(join(root, '.molylab-staging'))
    expect(await readFile(join(target, 's/SKILL.md'), 'utf8')).toBe('one')
    await mkdir(staging)
    await writeFile(join(staging, 'SKILL.md'), 'partial')
    throw new Error('copy interrupted')
  })
  await expect(placeSkill(library, 's', target)).rejects.toThrow()
  expect(await readFile(join(target, 's/SKILL.md'), 'utf8')).toBe('one')
  expect(await readdir(target)).toEqual(['s'])
  await expectNoStaging()
})

it('writes the stamp after the complete copy and before the placement appears', async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  let stamped = false
  vi.mocked(writeFile).mockImplementation(async (path, data, options) => {
    if (String(path).endsWith(STAMP_FILE)) {
      stamped = true
      expect(await readFile(join(dirname(String(path)), 'SKILL.md'), 'utf8')).toBe('one')
      await expect(lstat(join(target, 's'))).rejects.toMatchObject({ code: 'ENOENT' })
    }
    return actual.writeFile(path, data, options)
  })
  await placeSkill(library, 's', target)
  expect(stamped).toBe(true)
  await expectNoStaging()
})

it.each([false, true])(
  'keeps the destination intact when stamp writing fails (existing: %s)',
  async (existing) => {
    if (existing) await placeSkill(library, 's', target)
    else await mkdir(target)
    const before = await readdir(target)
    await writeFile(join(library, 's/SKILL.md'), 'two')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(writeFile).mockImplementation(async (path, data, options) => {
      if (String(path).endsWith(STAMP_FILE)) throw new Error('stamp interrupted')
      return actual.writeFile(path, data, options)
    })
    await expect(placeSkill(library, 's', target)).rejects.toThrow()
    if (existing) expect(await readFile(join(target, 's/SKILL.md'), 'utf8')).toBe('one')
    else await expect(lstat(join(target, 's'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readdir(target)).toEqual(before)
    await expectNoStaging()
  }
)

it('leaves the destination absent and cleans staging when the final rename fails', async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to === join(target, 's')) throw new Error('rename interrupted')
    return actual.rename(from, to)
  })
  await expect(placeSkill(library, 's', target)).rejects.toThrow()
  await expect(lstat(join(target, 's'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readdir(target)).toEqual([])
  await expectNoStaging()
})

it('preserves the copy failure when a redirected target is rejected', async () => {
  target = join(root, 'repo/.claude/skills')
  const outside = join(root, 'outside')
  await mkdir(outside)
  const copyError = new Error('copy interrupted')
  vi.mocked(cpTree).mockImplementationOnce(async () => {
    await rename(target, join(root, 'saved'))
    await symlink(outside, target)
    throw copyError
  })
  await expect(placeSkill(library, 's', target, { agentApproved: true })).rejects.toMatchObject({
    constructor: SkillTargetUnavailable,
    cause: { cause: copyError }
  })
  expect(await readdir(outside)).toEqual([])
})

it('preserves the copy failure when rechecking the target fails unexpectedly', async () => {
  target = join(root, 'repo/.claude/skills')
  const copyError = new Error('copy interrupted')
  const checkError = new Error('target check interrupted')
  vi.mocked(cpTree).mockImplementationOnce(async () => {
    vi.mocked(lstat).mockRejectedValueOnce(checkError)
    throw copyError
  })
  await expect(placeSkill(library, 's', target, { agentApproved: true })).rejects.toMatchObject({
    message: checkError.message,
    cause: { cause: copyError }
  })
})

it('preserves the unavailable-target error when cleanup encounters a non-directory parent', async () => {
  target = join(root, 'repo/.claude/skills')
  vi.mocked(cpTree).mockImplementationOnce(async () => {
    await rename(target, join(root, 'saved'))
    await writeFile(target, 'untouched')
    throw new SkillTargetUnavailable()
  })
  await expect(placeSkill(library, 's', target, { agentApproved: true })).rejects.toBeInstanceOf(
    SkillTargetUnavailable
  )
  expect(await readFile(target, 'utf8')).toBe('untouched')
})

it('rejects a staged link swapped during the target recheck before writing a stamp', async () => {
  target = join(root, 'repo/.claude/skills')
  const outside = join(root, 'outside')
  await mkdir(outside)
  await writeFile(join(outside, STAMP_FILE), 'untouched')
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  const copy = await vi.importActual<typeof import('../../../src/main/config/fs-safe')>(
    '../../../src/main/config/fs-safe'
  )
  vi.mocked(cpTree).mockImplementationOnce(async (from, staging, skip) => {
    const result = await copy.cpTree(from, staging, skip)
    vi.mocked(lstat).mockImplementation(async (path, options) => {
      const info = await fs.lstat(path, options)
      if (path === target) {
        await rm(staging, { recursive: true })
        await symlink(outside, staging)
        vi.mocked(lstat).mockReset()
      }
      return info
    })
    return result
  })
  await expect(placeSkill(library, 's', target, { agentApproved: true })).rejects.toBeInstanceOf(
    SkillTargetUnavailable
  )
  expect(await readdir(outside)).toEqual([STAMP_FILE])
  expect(await readFile(join(outside, STAMP_FILE), 'utf8')).toBe('untouched')
})

it('identifies an unavailable import target by its error type', () => {
  const input = { kind: 'folder' as const, location: '/source' }
  const unavailable = new SkillTargetUnavailable()
  expect(skillImportFailure(input, unavailable)).toBe(unavailable)
  const unrelated = new Error(unavailable.message)
  expect(skillImportFailure(input, unrelated)).not.toBe(unrelated)
})

it.each([false, true])(
  'restores the moved copy when replacement rename fails (guarded: %s)',
  async (agentApproved) => {
    if (agentApproved) target = join(root, 'repo/.claude/skills')
    await placeSkill(library, 's', target, { agentApproved })
    const stamp = await readFile(join(target, 's', STAMP_FILE), 'utf8')
    await writeFile(join(library, 's/SKILL.md'), 'two')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    let failed = false
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (to === join(target, 's') && !failed) {
        failed = true
        throw new Error('rename interrupted')
      }
      return actual.rename(from, to)
    })
    await expect(placeSkill(library, 's', target, { agentApproved })).rejects.toThrow()
    expect(await readFile(join(target, 's/SKILL.md'), 'utf8')).toBe('one')
    expect(await readFile(join(target, 's', STAMP_FILE), 'utf8')).toBe(stamp)
    expect(await readdir(join(dirname(target), '.molylab-trash'))).toEqual([])
  }
)

it.each([false, true])(
  'preserves the replacement failure and previous copy path when rollback fails (guarded: %s)',
  async (agentApproved) => {
    if (agentApproved) target = join(root, 'repo/.claude/skills')
    await placeSkill(library, 's', target, { agentApproved })
    await writeFile(join(library, 's/SKILL.md'), 'two')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    const original = new Error('rename interrupted')
    let previous = ''
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (to === join(target, 's')) {
        if (String(from).includes('.molylab-trash')) {
          previous = String(from)
          throw new Error('restore interrupted')
        }
        throw original
      }
      return actual.rename(from, to)
    })
    const error = await placeSkill(library, 's', target, { agentApproved }).catch(
      (error: unknown) => error
    )
    expect(error).toMatchObject({
      message: expect.stringContaining(fileFailed(join(target, 's'), original).message),
      cause: { cause: original }
    })
    expect(error).toMatchObject({
      errors: [
        expect.any(Error),
        {
          message: fileFailed(join(target, 's'), new Error('restore interrupted')).message,
          cause: { message: 'restore interrupted' }
        }
      ]
    })
    expect(previous).toContain('.molylab-trash')
    expect(error).toMatchObject({ message: expect.stringContaining(previous) })
    expect(await readFile(join(previous, 'SKILL.md'), 'utf8')).toBe('one')
  }
)

it.each([false, true])(
  'leaves current content in place without copying (normalise: %s)',
  async (normalise) => {
    await placeSkill(library, 's', target)
    if (normalise)
      await writeFile(
        join(target, 's', STAMP_FILE),
        JSON.stringify({ name: 's', libraryHash: 'old', contentHash: 'old' })
      )
    await rm(join(root, '.molylab-staging'), { recursive: true })
    vi.mocked(cpTree).mockClear()
    const before = await lstat(join(target, 's/SKILL.md'))
    await expect(placeSkill(library, 's', target)).resolves.toMatchObject({ state: 'current' })
    expect(cpTree).not.toHaveBeenCalled()
    expect((await lstat(join(target, 's/SKILL.md'))).ino).toBe(before.ino)
    expect(JSON.parse(await readFile(join(target, 's', STAMP_FILE), 'utf8'))).toMatchObject({
      libraryHash: expect.not.stringMatching(/^old$/),
      contentHash: expect.not.stringMatching(/^old$/)
    })
    await expect(lstat(join(root, '.molylab-staging'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(lstat(join(root, '.molylab-trash'))).rejects.toMatchObject({ code: 'ENOENT' })
  }
)

it('keeps a placement current after placing a skill with an escaping link twice', async () => {
  await writeFile(join(root, 'outside'), 'external')
  await symlink(join(root, 'outside'), join(library, 's/outside'))
  await placeSkill(library, 's', target)
  await placeSkill(library, 's', target)
  expect(await classifyPlacement(target, 's', await hashSkillFolder(join(library, 's')))).toBe(
    'current'
  )
})

it('does not create a skills folder through a parent linked while creating missing folders', async () => {
  target = join(root, 'repo/.claude/skills')
  await mkdir(join(root, 'repo'))
  const outside = join(root, 'outside')
  await mkdir(outside)
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(mkdir).mockImplementation(async (path, options) => {
    if (path === join(root, 'repo/.claude') || path === target) {
      await actual.symlink(outside, join(root, 'repo/.claude'))
      vi.mocked(mkdir).mockImplementation(actual.mkdir)
    }
    return actual.mkdir(path, options)
  })
  await expect(placeSkill(library, 's', target, { agentApproved: true })).rejects.toThrow()
  expect(await readdir(outside)).toEqual([])
})

it('reports non-Error failures with the shared error reader', async () => {
  await placeSkill(library, 's', target)
  await writeFile(join(library, 's/SKILL.md'), 'two')
  const placement = await import('../../../src/main/skills/placement-state')
  const classify = vi
    .spyOn(placement, 'classifySkillFolder')
    .mockRejectedValueOnce('copy interrupted')
  const { refreshSkill } = await import('../../../src/main/skills/placement')
  expect((await refreshSkill(library, 's', [target])).failed).toEqual([
    { path: join(target, 's'), message: 'copy interrupted' }
  ])
  classify.mockRestore()
})
