import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { readSkillMeta } from '../../../src/main/skills/skill-meta'
import { tempRoot } from '../../fixtures/skills'

let folder: string
let file: string

beforeEach(() => {
  folder = tempRoot('moly-skill-meta')
  file = join(folder, 'SKILL.md')
})

describe('skill front matter', () => {
  it.each(['\n', '\r\n'])('ignores a leading byte order mark with %j line endings', async (eol) => {
    const text = ['\uFEFF---', 'name: pdf', 'description: Works with PDFs', '---', 'Body'].join(eol)
    writeFileSync(file, text)

    expect(await readSkillMeta(folder)).toEqual({
      ok: true,
      name: 'pdf',
      description: 'Works with PDFs',
      compatibility: null,
      text,
      marker: 'SKILL.md'
    })
  })

  it.each(['Just text', '---\nname: pdf\ndescription: Works with PDFs', '\uFEFF---\nname: pdf'])(
    'names missing front matter for an absent or unclosed block: %j',
    async (text) => {
      writeFileSync(file, text)

      expect(await readSkillMeta(folder)).toEqual({
        ok: false,
        error: `The front matter of ${file} is missing`
      })
    }
  )

  it.each([
    ['name', 'description: Works with PDFs'],
    ['description', 'name: pdf'],
    ['name', '']
  ])('keeps the missing %s error for a closed block', async (field, yaml) => {
    writeFileSync(file, `---\n${yaml}\n---\nBody`)

    expect(await readSkillMeta(folder)).toEqual({
      ok: false,
      error: `The front matter of ${file} has no ${field}`
    })
  })

  it('keeps the invalid YAML error for a broken closed block', async () => {
    writeFileSync(file, '---\nname: [oops\n---\nBody')

    expect(await readSkillMeta(folder)).toEqual({
      ok: false,
      error: `The front matter of ${file} is not valid YAML`
    })
  })

  it('reports a missing name for an empty closed block', async () => {
    writeFileSync(file, '---\n---\nBody')

    expect(await readSkillMeta(folder)).toEqual({
      ok: false,
      error: `The front matter of ${file} has no name`
    })
  })
})

it('uses the display path when the skill marker is not a file', async () => {
  mkdirSync(file)
  const display = '/archives/source.zip/nested/SKILL.md'
  const result = await readSkillMeta(folder, display)
  expect(result).toEqual({ ok: false, error: `${display} is not a regular file` })
  expect(JSON.stringify(result)).not.toContain(folder)
})
