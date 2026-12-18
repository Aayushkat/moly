import { symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { inspectSkillSource } from '../../../src/main/skills/import-skills'
import { tempRoot, writeSkill } from '../../fixtures/skills'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
afterEach(() => vi.unstubAllEnvs())

it('adds a folder named like an archive as a folder', async () => {
  const root = tempRoot('import-skills')
  await writeSkill(join(root, 'pack.zip', 'alpha'), 'alpha')
  const found = await inspectSkillSource(
    join(root, 'library'),
    { kind: 'zip', location: join(root, 'pack.zip') },
    {}
  )
  expect(found.map((skill) => skill.name)).toEqual(['alpha'])
})

it('adds a link to a skill folder like the folder it points at', async () => {
  const root = tempRoot('import-skills')
  await writeSkill(join(root, 'real'), 'alpha')
  await symlink(join(root, 'real'), join(root, 'link'))
  const found = await inspectSkillSource(
    join(root, 'library'),
    { kind: 'folder', location: join(root, 'link') },
    {}
  )
  expect(found.map((skill) => skill.name)).toEqual(['alpha'])
})

it('expands a home path in the main process', async () => {
  const root = tempRoot('import-skills')
  await writeSkill(join(root, 'mine', 'alpha'), 'alpha')
  vi.stubEnv('HOME', root)
  const found = await inspectSkillSource(
    join(root, 'library'),
    { kind: 'folder', location: '~/mine' },
    {}
  )
  expect(found.map((skill) => skill.name)).toEqual(['alpha'])
})

it('still rejects a plain file given as a folder', async () => {
  const root = tempRoot('import-skills')
  await writeFile(join(root, 'file'), 'x')
  await expect(
    inspectSkillSource(join(root, 'library'), { kind: 'folder', location: join(root, 'file') }, {})
  ).rejects.toThrow('is a file, not a skill folder')
})
