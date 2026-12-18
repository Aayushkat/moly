import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkSkillFormat, type SkillFormatInput } from '../../src/main/skills/skill-format'
import { parseFrontmatter } from '../../src/main/config/readers/frontmatter'
import { readSkillDetail } from '../../src/main/skills/detail'
import { inspectSkillSource, addSkills } from '../../src/main/skills/import-skills'
import { writeLibraryIndex } from '../../src/main/skills/library-index'
import { skillMarkdown, tempRoot, writeSkill } from '../fixtures/skills'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))

const valid: SkillFormatInput = {
  name: 'pdf-tools',
  description: 'Works with PDFs',
  compatibility: null,
  folder: 'pdf-tools'
}
const rules = (input: Partial<SkillFormatInput>): string[] =>
  checkSkillFormat({ ...valid, ...input }).map((issue) => issue.rule)

describe('checkSkillFormat', () => {
  it('passes a skill that follows every rule', () => {
    expect(checkSkillFormat(valid)).toEqual([])
    expect(
      checkSkillFormat({
        name: 'a'.repeat(64),
        description: 'd'.repeat(1024),
        compatibility: 'c'.repeat(500),
        folder: 'a'.repeat(64)
      })
    ).toEqual([])
  })

  it.each([
    ['', 'nameLength'],
    ['a'.repeat(65), 'nameLength'],
    ['Pdf-tools', 'nameCapitals'],
    ['pdf_tools', 'nameCharacters'],
    ['pdf tools', 'nameCharacters'],
    ['-pdf', 'nameHyphenEdge'],
    ['pdf-', 'nameHyphenEdge'],
    ['pdf--tools', 'nameDoubleHyphen']
  ])('flags the name %j as %s', (name, rule) => {
    expect(rules({ name, folder: name })).toContain(rule)
  })

  it('flags a name that differs from its folder', () => {
    expect(rules({ folder: 'other' })).toEqual(['nameFolder'])
  })

  it('skips the folder rule when no folder is given', () => {
    expect(rules({ folder: undefined })).toEqual([])
  })

  it.each([
    ['', 'descriptionLength'],
    ['d'.repeat(1025), 'descriptionLength']
  ])('flags a description of %j characters', (description, rule) => {
    expect(rules({ description })).toEqual([rule])
  })

  it('flags a compatibility over 500 characters', () => {
    expect(rules({ compatibility: 'c'.repeat(501) })).toEqual(['compatibilityLength'])
  })

  it('counts description, compatibility and name lengths in characters, not code units', () => {
    expect(rules({ description: '😀'.repeat(1024) })).toEqual([])
    expect(rules({ description: '😀'.repeat(1025) })).toEqual(['descriptionLength'])
    expect(rules({ compatibility: '😀'.repeat(500) })).toEqual([])
    expect(rules({ compatibility: '😀'.repeat(501) })).toEqual(['compatibilityLength'])
    expect(rules({ name: '😀'.repeat(64), folder: undefined })).not.toContain('nameLength')
    expect(rules({ name: '😀'.repeat(65), folder: undefined })).toContain('nameLength')
  })

  it('says in plain words what is wrong', () => {
    expect(checkSkillFormat({ ...valid, name: 'Pdf', folder: 'Pdf' })[0].message).toBe(
      'Name has capital letters — some agents skip it'
    )
  })
})

describe('front matter compatibility', () => {
  it('reads the field when present', () => {
    expect(parseFrontmatter('---\nname: a\ncompatibility: Needs git\n---\n').compatibility).toBe(
      'Needs git'
    )
    expect(parseFrontmatter('---\nname: a\n---\n').compatibility).toBeNull()
  })
})

describe('skill detail', () => {
  afterEach(() => vi.unstubAllEnvs())

  async function install(markdown: string, folder: string): Promise<void> {
    const root = tempRoot('skill-format-detail')
    vi.stubEnv('MOLY_HOME', root)
    await mkdir(join(root, 'skills', folder), { recursive: true })
    await writeFile(join(root, 'skills', folder, 'SKILL.md'), markdown)
    await writeLibraryIndex(join(root, 'skills'), {
      version: 1,
      skills: {
        [folder]: { source: { kind: 'folder', path: '/s' }, hash: 'h', tags: [], addedAt: 'today' }
      }
    })
  }

  it('warns about a broken skill and keeps it readable', async () => {
    await install(skillMarkdown('Pdf', 'Works', '# Guide'), 'pdf')
    const detail = await readSkillDetail('pdf')
    expect(detail.formatIssues).toEqual([
      'Name has capital letters — some agents skip it',
      'Name does not match its folder name — some agents skip it'
    ])
    expect(detail.markdown).toContain('# Guide')
  })

  it('gives the real reason when the front matter is missing', async () => {
    await install('# Guide', 'pdf')
    const detail = await readSkillDetail('pdf')
    expect(detail.formatIssues).toHaveLength(1)
    expect(detail.formatIssues[0]).toContain('front matter')
  })

  it('has no warning for a skill that passes', async () => {
    await install(skillMarkdown('pdf', 'Works', '# Guide'), 'pdf')
    const detail = await readSkillDetail('pdf')
    expect(detail.formatIssues).toEqual([])
    expect(detail.long).toBe(false)
  })

  it('reports what the skill costs when it runs', async () => {
    const body = 'x'.repeat(4000)
    await install(skillMarkdown('pdf', 'Works', body), 'pdf')
    const detail = await readSkillDetail('pdf')
    expect(detail.runTokens).toBe(Math.ceil(skillMarkdown('pdf', 'Works', body).length / 4))
  })

  it('flags only a SKILL.md over 500 lines as long', async () => {
    const lines = (count: number): string =>
      skillMarkdown(
        'pdf',
        'Works',
        Array(count - 4)
          .fill('line')
          .join('\n')
      )
    await install(lines(500), 'pdf')
    expect((await readSkillDetail('pdf')).long).toBe(false)
    await install(lines(501), 'pdf')
    expect((await readSkillDetail('pdf')).long).toBe(true)
  })
})

describe('adding a skill', () => {
  async function source(
    name: string,
    description = 'Works',
    compatibility?: string
  ): Promise<{ library: string; input: { kind: 'folder'; location: string } }> {
    const root = tempRoot('skill-format-add')
    const folder = join(root, 'src', name)
    await writeSkill(folder, name, description)
    if (compatibility !== undefined)
      await writeFile(
        join(folder, 'SKILL.md'),
        `---\nname: ${name}\ndescription: ${description}\ncompatibility: ${compatibility}\n---\n`
      )
    return { library: join(root, 'lib'), input: { kind: 'folder' as const, location: folder } }
  }

  it('refuses a skill that breaks a rule and writes nothing', async () => {
    const { library, input } = await source('Pdf')
    await expect(addSkills(library, input, ['Pdf'], [], {})).rejects.toThrow(
      'Pdf breaks the SKILL.md format: Name has capital letters — some agents skip it'
    )
    expect(existsSync(join(library, 'Pdf'))).toBe(false)
  })

  it('refuses a compatibility over 500 characters', async () => {
    const { library, input } = await source('pdf', 'Works', 'c'.repeat(501))
    await expect(addSkills(library, input, ['pdf'], [], {})).rejects.toThrow('Compatibility')
  })

  it('still lists the skills of a source when a sibling breaks a rule', async () => {
    const { library, input } = await source('pdf')
    await writeSkill(join(input.location, '..', 'Bad'), 'Bad', 'Works')
    const found = await inspectSkillSource(
      library,
      { kind: 'folder', location: join(input.location, '..') },
      {}
    )
    expect(found.map((skill) => skill.name).sort()).toEqual(['Bad', 'pdf'])
  })

  it('adds a skill that passes every rule', async () => {
    const { library, input } = await source('pdf')
    expect((await inspectSkillSource(library, input, {})).map((skill) => skill.name)).toEqual([
      'pdf'
    ])
  })
})
