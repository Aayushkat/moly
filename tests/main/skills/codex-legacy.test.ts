import type { SkillsTarget } from '../../../src/shared/types'
import { chmod, lstat, mkdir, rename, symlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../../src/main/store'
import { moveLegacyCodexCopies } from '../../../src/main/skills/codex-legacy'
import { readSkillActivity } from '../../../src/main/skills/activity'
import * as libraryIndex from '../../../src/main/skills/library-index'
import { readLibraryIndex } from '../../../src/main/skills/library-index'
import { placeSkill } from '../../../src/main/skills/placement'
import { readSkills } from '../../../src/main/skills/screen-data'
import { skillTargets } from '../../../src/main/skills/targets'
import { t } from '../../../src/renderer/src/strings/t'
import { seedLibrary, tempRoot, writeSkill } from '../../fixtures/skills'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))

let root: string
const agentsDir = (): string => join(root, 'agents/skills')
const codexDir = (): string => join(root, 'codex/skills')
const claudeDir = (): string => join(root, 'claude/skills')

async function setup(): Promise<string> {
  root = tempRoot('codex-legacy')
  vi.stubEnv('MOLY_HOME', root)
  vi.stubEnv('MOLY_CLAUDE_BASE', join(root, 'claude'))
  vi.stubEnv('MOLY_CODEX_BASE', join(root, 'codex'))
  vi.stubEnv('MOLY_AGENTS_BASE', join(root, 'agents'))
  const library = join(root, 'skills')
  await seedLibrary(library, ['alpha', 'beta'], { description: 'Review code' })
  return library
}

async function codexTarget(): Promise<SkillsTarget> {
  const target = (await readSkills(defaultState())).scopes[0].targets.find(
    ({ vendor }) => vendor === 'codex'
  )
  if (!target) throw new Error('no codex target')
  return target
}

const exists = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    () => false
  )

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it('moves a stamped copy from ~/.codex/skills to ~/.agents/skills, records it and logs it', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', codexDir())
  await moveLegacyCodexCopies(library, skillTargets(defaultState()))
  expect(await exists(join(codexDir(), 'alpha'))).toBe(false)
  expect(await exists(join(agentsDir(), 'alpha/.molylab-skill.json'))).toBe(true)
  expect((await readLibraryIndex(library)).skills.alpha.placements).toEqual([agentsDir()])
  expect((await readSkillActivity(library)).map(({ skill, action }) => [skill, action])).toEqual([
    ['alpha', 'moved']
  ])
})

it('leaves a folder without the stamp where it is', async () => {
  const library = await setup()
  await writeSkill(join(codexDir(), 'mine'), 'mine', 'Mine')
  await moveLegacyCodexCopies(library, skillTargets(defaultState()))
  expect(await exists(join(codexDir(), 'mine'))).toBe(true)
  expect(await exists(join(agentsDir(), 'mine'))).toBe(false)
  expect(await readSkillActivity(library)).toEqual([])
})

it('keeps the old copy listed under the old folder when the name is taken in ~/.agents/skills', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', codexDir())
  await writeSkill(join(agentsDir(), 'alpha'), 'alpha', 'Other')
  await moveLegacyCodexCopies(library, skillTargets(defaultState()))
  expect(await exists(join(codexDir(), 'alpha/SKILL.md'))).toBe(true)
  const codex = await codexTarget()
  expect(codex.legacy.map((skill) => skill.path)).toEqual([join(codexDir(), 'alpha')])
})

it('lists nothing as the old folder when it is the same folder as ~/.agents/skills', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', agentsDir())
  await mkdir(join(root, 'codex'), { recursive: true })
  await symlink(agentsDir(), codexDir())
  await moveLegacyCodexCopies(library, skillTargets(defaultState()))
  const codex = await codexTarget()
  expect(codex.legacy).toEqual([])
  expect(Object.keys(codex.states)).toEqual(['alpha', 'beta'])
  expect(await readSkillActivity(library)).toEqual([])
})

it('moves only top-level folders that keep the stamp name', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', join(codexDir(), 'group'))
  await placeSkill(library, 'beta', codexDir())
  await rename(join(codexDir(), 'beta'), join(codexDir(), 'renamed'))
  await moveLegacyCodexCopies(library, skillTargets(defaultState()))
  expect(await exists(join(codexDir(), 'group/alpha'))).toBe(true)
  expect(await exists(join(codexDir(), 'renamed'))).toBe(true)
  expect(await exists(agentsDir())).toBe(false)
})

it('reports a copy that fails to move and still moves the others', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', codexDir())
  await placeSkill(library, 'beta', codexDir())
  const failure = new Error('record failed')
  vi.spyOn(libraryIndex, 'recordSkillPlacement').mockRejectedValueOnce(failure)
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  await moveLegacyCodexCopies(library, skillTargets(defaultState()))
  expect(report).toHaveBeenCalledWith(t('skills.legacyMoveFailed'), failure)
  expect(await exists(join(agentsDir(), 'beta/.molylab-skill.json'))).toBe(true)
})

it('keeps a copy that a Claude link points into, so the link keeps working', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', codexDir())
  await placeSkill(library, 'beta', codexDir())
  await mkdir(claudeDir(), { recursive: true })
  await symlink(join(codexDir(), 'alpha'), join(claudeDir(), 'alpha'))
  await moveLegacyCodexCopies(library, skillTargets(defaultState()))
  expect(await exists(join(claudeDir(), 'alpha/SKILL.md'))).toBe(true)
  expect(await exists(join(agentsDir(), 'alpha'))).toBe(false)
  expect(await exists(join(agentsDir(), 'beta'))).toBe(true)
  expect((await codexTarget()).legacy.map((skill) => skill.path)).toEqual([
    join(codexDir(), 'alpha')
  ])
})

it('keeps a copy that a link under another name points into', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', codexDir())
  await mkdir(claudeDir(), { recursive: true })
  await symlink(join(codexDir(), 'alpha'), join(claudeDir(), 'renamed'))
  await moveLegacyCodexCopies(library, skillTargets(defaultState()))
  expect(await exists(join(claudeDir(), 'renamed/SKILL.md'))).toBe(true)
  expect(await exists(join(agentsDir(), 'alpha'))).toBe(false)
})

it('moves nothing when the Claude skills folder is a link to the old Codex folder', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', codexDir())
  await mkdir(join(root, 'claude'), { recursive: true })
  await symlink(codexDir(), claudeDir())
  await moveLegacyCodexCopies(library, skillTargets(defaultState()))
  expect(await exists(join(claudeDir(), 'alpha/SKILL.md'))).toBe(true)
  expect(await exists(join(agentsDir(), 'alpha'))).toBe(false)
})

it('keeps a copy that a link points inside of', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', codexDir())
  await mkdir(join(codexDir(), 'alpha/references'), { recursive: true })
  await mkdir(claudeDir(), { recursive: true })
  await symlink(join(codexDir(), 'alpha/references'), join(claudeDir(), 'refs'))
  await moveLegacyCodexCopies(library, skillTargets(defaultState()))
  expect(await exists(join(codexDir(), 'alpha'))).toBe(true)
  expect(await exists(join(agentsDir(), 'alpha'))).toBe(false)
})

it('keeps a copy that a linked SKILL.md in another target points into', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', codexDir())
  await placeSkill(library, 'beta', codexDir())
  await mkdir(join(claudeDir(), 'alpha'), { recursive: true })
  await symlink(join(codexDir(), 'alpha/SKILL.md'), join(claudeDir(), 'alpha/SKILL.md'))
  await moveLegacyCodexCopies(library, skillTargets(defaultState()))
  expect(await exists(join(agentsDir(), 'beta'))).toBe(true)
  expect(await exists(join(claudeDir(), 'alpha/SKILL.md'))).toBe(true)
  expect(await exists(join(codexDir(), 'alpha/SKILL.md'))).toBe(true)
  expect(await exists(join(agentsDir(), 'alpha'))).toBe(false)
})

it('keeps a copy that a link inside ~/.agents/skills points into', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', codexDir())
  await mkdir(agentsDir(), { recursive: true })
  await symlink(join(codexDir(), 'alpha'), join(agentsDir(), 'other'))
  await moveLegacyCodexCopies(library, skillTargets(defaultState()))
  expect(await exists(join(agentsDir(), 'other/SKILL.md'))).toBe(true)
  expect(await exists(join(codexDir(), 'alpha/SKILL.md'))).toBe(true)
  expect(await exists(join(agentsDir(), 'alpha'))).toBe(false)
})

it('keeps a copy that a linked SKILL.md inside ~/.agents/skills points into', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', codexDir())
  await mkdir(join(agentsDir(), 'mine'), { recursive: true })
  await symlink(join(codexDir(), 'alpha/SKILL.md'), join(agentsDir(), 'mine/SKILL.md'))
  await moveLegacyCodexCopies(library, skillTargets(defaultState()))
  expect(await exists(join(agentsDir(), 'mine/SKILL.md'))).toBe(true)
  expect(await exists(join(codexDir(), 'alpha/SKILL.md'))).toBe(true)
  expect(await exists(join(agentsDir(), 'alpha'))).toBe(false)
})

const rootUser = process.getuid?.() === 0

const odd = {
  'a link loop at the top level': async (dir: string) => {
    await mkdir(dir, { recursive: true })
    await symlink(join(dir, 'loop-b'), join(dir, 'loop-a'))
    await symlink(join(dir, 'loop-a'), join(dir, 'loop-b'))
  },
  'a link loop one level down': async (dir: string) => {
    await mkdir(join(dir, 'group'), { recursive: true })
    await symlink(join(dir, 'group/loop-b'), join(dir, 'group/loop-a'))
    await symlink(join(dir, 'group/loop-a'), join(dir, 'group/loop-b'))
  },
  'a folder that cannot be listed': async (dir: string) => {
    await mkdir(join(dir, 'locked'), { recursive: true })
    await chmod(join(dir, 'locked'), 0o000)
  },
  'a folder that cannot be listed one level down': async (dir: string) => {
    await mkdir(join(dir, 'group/locked'), { recursive: true })
    await chmod(join(dir, 'group/locked'), 0o000)
  }
}

for (const [place, dir] of [
  ['~/.agents/skills', agentsDir],
  ['~/.claude/skills', claudeDir],
  ['~/.codex/skills', codexDir]
] as const) {
  for (const [name, make] of Object.entries(odd)) {
    it.skipIf(rootUser && name.startsWith('a folder that cannot be listed'))(
      `passes over ${name} in ${place} and still moves the copy nothing reaches`,
      async () => {
        const library = await setup()
        await placeSkill(library, 'alpha', codexDir())
        await make(dir())
        try {
          await moveLegacyCodexCopies(library, skillTargets(defaultState()))
        } finally {
          await chmod(join(dir(), 'locked'), 0o700).catch(() => {})
          await chmod(join(dir(), 'group/locked'), 0o700).catch(() => {})
        }
        expect(await exists(join(codexDir(), 'alpha'))).toBe(false)
        expect(await exists(join(agentsDir(), 'alpha/.molylab-skill.json'))).toBe(true)
      }
    )
  }
}

for (const [name, make] of [
  [
    'is itself a link loop',
    async (dir: string) => {
      await mkdir(dirname(dir), { recursive: true })
      await symlink(dir, dir)
    }
  ],
  [
    'cannot be listed',
    async (dir: string) => {
      await mkdir(dir, { recursive: true })
      await chmod(dir, 0o000)
    }
  ]
] as const) {
  it.skipIf(rootUser && name === 'cannot be listed')(
    `passes over a ~/.claude/skills that ${name} and still moves the copy`,
    async () => {
      const library = await setup()
      await placeSkill(library, 'alpha', codexDir())
      await make(claudeDir())
      try {
        await moveLegacyCodexCopies(library, skillTargets(defaultState()))
      } finally {
        await chmod(claudeDir(), 0o700).catch(() => {})
      }
      expect(await exists(join(codexDir(), 'alpha'))).toBe(false)
      expect(await exists(join(agentsDir(), 'alpha/.molylab-skill.json'))).toBe(true)
    }
  )
}
