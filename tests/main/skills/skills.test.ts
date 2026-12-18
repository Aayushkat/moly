import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hashSkillFolder, STAMP_FILE } from '../../../src/main/skills/content-hash'
import { findSkills } from '../../../src/main/skills/discover'
import { readLibraryIndex, writeLibraryIndex } from '../../../src/main/skills/library-index'
import { readSkillMeta } from '../../../src/main/skills/skill-meta'
import { paths } from '../../../src/main/paths'
import { skillMarkdown, tempRoot } from '../../fixtures/skills'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))

let root: string

beforeEach(() => {
  root = tempRoot('moly-skills')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

function put(relative: string, text = 'x'): string {
  const file = join(root, relative)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}

describe('library path', () => {
  it('lives under the Moly home folder', () => {
    vi.stubEnv('MOLY_HOME', root)
    expect(paths.skillsLibrary()).toBe(join(root, 'skills'))
  })
})

describe('findSkills', () => {
  it('accepts SKILL.md and skill.md, never README.md or CLAUDE.md', async () => {
    put('upper/SKILL.md')
    put('lower/skill.md')
    put('readme/README.md')
    put('claude/CLAUDE.md')
    expect((await findSkills(root)).map((s) => s.folder)).toEqual([
      join(root, 'lower'),
      join(root, 'upper')
    ])
  })

  it('finds skills in group folders up to 4 levels deep and no deeper', async () => {
    put('a/b/c/four/SKILL.md')
    put('a/b/c/d/five/SKILL.md')
    expect((await findSkills(root)).map((s) => s.folder)).toEqual([join(root, 'a/b/c/four')])
  })

  it('finds a source that is itself one skill', async () => {
    put('SKILL.md')
    expect((await findSkills(root)).map((s) => s.folder)).toEqual([root])
  })

  it('does not search inside a skill folder', async () => {
    put('outer/SKILL.md')
    put('outer/inner/SKILL.md')
    expect((await findSkills(root)).map((s) => s.folder)).toEqual([join(root, 'outer')])
  })

  it('is empty for a missing root', async () => {
    expect(await findSkills(join(root, 'nothing'))).toEqual([])
  })
})

describe('hashSkillFolder', () => {
  it('ignores bytecode, __pycache__ and the stamp file', async () => {
    put('s/SKILL.md', 'body')
    put('s/run.py', 'print(1)')
    const before = await hashSkillFolder(join(root, 's'))
    put('s/run.pyc')
    put('s/__pycache__/run.cpython-312.pyc')
    put(`s/${STAMP_FILE}`, '{}')
    expect(await hashSkillFolder(join(root, 's'))).toBe(before)
  })

  it('changes when only a file is renamed', async () => {
    put('s/SKILL.md', 'body')
    put('s/a.md', 'same')
    const before = await hashSkillFolder(join(root, 's'))
    renameSync(join(root, 's/a.md'), join(root, 's/b.md'))
    expect(await hashSkillFolder(join(root, 's'))).not.toBe(before)
  })

  it('covers files nested deeper than the usual walk depth', async () => {
    const deep = 'd/'.repeat(15)
    put('s/SKILL.md', 'body')
    const before = await hashSkillFolder(join(root, 's'))
    put(`s/${deep}f.txt`, 'one')
    const one = await hashSkillFolder(join(root, 's'))
    put(`s/${deep}f.txt`, 'two')
    expect(new Set([before, one, await hashSkillFolder(join(root, 's'))]).size).toBe(3)
  })

  it('fails for a missing folder', async () => {
    await expect(hashSkillFolder(join(root, 'absent'))).rejects.toThrow(join(root, 'absent'))
  })

  it('is the same for the same content in another folder', async () => {
    put('a/SKILL.md', 'body')
    put('a/dir/f.txt', 'f')
    put('b/SKILL.md', 'body')
    put('b/dir/f.txt', 'f')
    expect(await hashSkillFolder(join(root, 'a'))).toBe(await hashSkillFolder(join(root, 'b')))
  })
})

describe('readSkillMeta', () => {
  it('reads skill.md when SKILL.md is absent', async () => {
    const text = skillMarkdown('low', 'Lower case', '')
    put('s/skill.md', text)
    expect(await readSkillMeta(join(root, 's'))).toEqual({
      ok: true,
      name: 'low',
      description: 'Lower case',
      compatibility: null,
      text,
      marker: expect.stringMatching(/^skill\.md$/i)
    })
  })

  it('reports an unreadable file with its path', async () => {
    const meta = await readSkillMeta(join(root, 'absent'))
    expect(meta.ok).toBe(false)
    if (!meta.ok) expect(meta.error).toContain(join(root, 'absent'))
  })
})

describe('library index', () => {
  const index = {
    version: 1 as const,
    skills: {
      pdf: {
        source: {
          kind: 'git' as const,
          url: 'https://x/y.git',
          ref: 'main',
          subpath: 'pdf',
          commit: 'abc'
        },
        hash: 'h1',
        tags: ['docs'],
        addedAt: '2026-11-14T00:00:00.000Z'
      },
      local: {
        source: { kind: 'folder' as const, path: '/tmp/local' },
        hash: 'h2',
        tags: [],
        addedAt: '2026-11-14T00:00:00.000Z'
      },
      packed: {
        source: { kind: 'zip' as const, file: 'packed.zip' },
        hash: 'h3',
        tags: [],
        addedAt: '2026-11-14T00:00:00.000Z'
      }
    }
  }

  it('is empty when no index exists yet', async () => {
    expect(await readLibraryIndex(root)).toEqual({ version: 1, skills: {} })
  })

  it('round-trips and leaves no temporary file', async () => {
    await writeLibraryIndex(root, index)
    expect(await readLibraryIndex(root)).toEqual(index)
    expect(readdirSync(root)).toEqual(['.library.json'])
  })

  it('creates the library folder when writing', async () => {
    const library = join(root, 'nested', 'skills')
    await writeLibraryIndex(library, index)
    expect(await readLibraryIndex(library)).toEqual(index)
  })

  it('refuses an index that is not JSON or has the wrong shape, naming the path, and keeps it', async () => {
    const file = put('.library.json', '{broken')
    await expect(readLibraryIndex(root)).rejects.toThrow(file)
    writeFileSync(file, JSON.stringify({ version: 1, skills: { a: { hash: 1 } } }))
    await expect(readLibraryIndex(root)).rejects.toThrow(file)
    expect(readFileSync(file, 'utf8')).toContain('"hash":1')
  })
})
