import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { hashSkillFolder, STAMP_FILE } from '../../../src/main/skills/content-hash'
import { tempRoot } from '../../fixtures/skills'

let folder: string

beforeEach(() => {
  folder = tempRoot('moly-content-hash')
})

describe('hashSkillFolder edits', () => {
  it.each([
    ['644', '744'],
    ['755', '655']
  ])('changes when the owner exec bit changes from %s to %s', async (before, after) => {
    const scripts = join(folder, 'scripts')
    mkdirSync(scripts)
    const file = join(scripts, 'run.sh')
    writeFileSync(file, 'echo hello')
    chmodSync(file, parseInt(before, 8))
    const hash = await hashSkillFolder(folder)

    chmodSync(file, parseInt(after, 8))
    expect(await hashSkillFolder(folder)).not.toBe(hash)

    chmodSync(file, parseInt(before, 8))
    expect(await hashSkillFolder(folder)).toBe(hash)
  })

  it('ignores other mode bits', async () => {
    const file = join(folder, 'run.sh')
    writeFileSync(file, 'echo hello')
    chmodSync(file, 0o604)
    const hash = await hashSkillFolder(folder)

    chmodSync(file, 0o677)
    expect(await hashSkillFolder(folder)).toBe(hash)
  })

  it('hashes a stamp-named file at depth 1', async () => {
    const nested = join(folder, 'nested')
    mkdirSync(nested, { recursive: true })
    const before = await hashSkillFolder(folder)
    const file = join(nested, STAMP_FILE)
    writeFileSync(file, 'one')
    const added = await hashSkillFolder(folder)
    expect(added).not.toBe(before)

    writeFileSync(file, 'two')
    expect(await hashSkillFolder(folder)).not.toBe(added)

    rmSync(file)
    expect(await hashSkillFolder(folder)).toBe(before)
  })

  it('ignores the root stamp including its content and owner exec bit', async () => {
    writeFileSync(join(folder, 'SKILL.md'), 'Body')
    const hash = await hashSkillFolder(folder)
    const stamp = join(folder, STAMP_FILE)
    writeFileSync(stamp, 'one')
    chmodSync(stamp, 0o755)
    writeFileSync(stamp, 'two')
    expect(await hashSkillFolder(folder)).toBe(hash)
  })

  it('ignores Python bytecode and cache directories at depth 1', async () => {
    const nested = join(folder, 'nested')
    mkdirSync(nested, { recursive: true })
    const hash = await hashSkillFolder(folder)
    const cache = join(nested, '__pycache__')
    mkdirSync(cache)
    writeFileSync(join(cache, 'authored.txt'), 'ignored')
    writeFileSync(join(nested, 'run.pyc'), 'bytecode')
    expect(await hashSkillFolder(folder)).toBe(hash)
  })
})

describe('hashSkillFolder errors', () => {
  it('explains that a file is not a skill folder and names its path', async () => {
    const file = join(folder, 'SKILL.md')
    writeFileSync(file, 'Body')

    await expect(hashSkillFolder(file)).rejects.toThrow(`${file} is a file, not a skill folder`)
  })
})
