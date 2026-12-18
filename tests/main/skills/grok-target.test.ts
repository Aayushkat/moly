import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { paths } from '../../../src/main/paths'
import { defaultState } from '../../../src/main/store'
import { placementService } from '../../../src/main/skills/placement-service'
import { hashSkillFolder, STAMP_FILE } from '../../../src/main/skills/content-hash'
import { readSkills } from '../../../src/main/skills/screen-data'
import { ensureStrictHome } from '../../../src/main/strict/strict-home'
import { tempRoot, skillMarkdown, seedLibrary } from '../../fixtures/skills'
import { systemPath } from '../../fixtures/platform'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
let root: string
beforeEach(async () => {
  root = tempRoot('grok-skills')
  vi.stubEnv('MOLY_HOME', root)
  vi.stubEnv('MOLY_CLAUDE_BASE', join(root, 'claude'))
  vi.stubEnv('MOLY_CODEX_BASE', join(root, 'codex'))
  vi.stubEnv('MOLY_AGENTS_BASE', join(root, 'agents'))
  const library = paths.skillsLibrary()
  await seedLibrary(library, ['alpha'], {
    description: 'Test skill',
    body: 'One',
    source: { kind: 'folder', path: join(root, 'source') }
  })
})
afterEach(async () => {
  vi.unstubAllEnvs()
})

it.each(['shared', 'own'] as const)(
  'creates and stamps a %s space Grok copy and keeps it through home preparation',
  async (mode) => {
    const state = defaultState()
    const space = state.spaces[0]
    space.configMode = mode
    space.ownConfigDir = mode === 'own' ? join(root, 'config') : null
    const id = `space:${space.id}:grok`
    const home = paths.strictHome(space.id)
    const dir = join(home, '.agents/skills')
    const { api } = placementService(
      () => state,
      async () => ({}),
      () => {}
    )
    await expect(lstat(dir)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await api.placeSkill('alpha', id, false)).toMatchObject({ state: 'current' })
    expect((await lstat(join(dir, 'alpha'))).isDirectory()).toBe(true)
    const stamp = await readFile(join(dir, 'alpha', STAMP_FILE), 'utf8')
    expect(JSON.parse(stamp)).toMatchObject({
      name: 'alpha',
      libraryHash: await hashSkillFolder(join(paths.skillsLibrary(), 'alpha'))
    })
    const realHome = join(root, 'real')
    await mkdir(realHome)
    for (let start = 0; start < 2; start++) {
      await ensureStrictHome({
        home,
        realHome,
        links: [],
        forbiddenRoots: [root],
        loginPath: systemPath(),
        shimsDir: join(root, 'shims')
      })
      expect(await readFile(join(dir, 'alpha', STAMP_FILE), 'utf8')).toBe(stamp)
      expect(
        (await readSkills(state)).scopes
          .find((s) => s.scope.kind === 'space')
          ?.targets.find((t) => t.vendor === 'grok')?.states.alpha
      ).toBe('current')
    }
    expect(await api.removeSkill('alpha', id)).toMatchObject({ state: 'absent' })
    const trash = join(home, '.agents/.molylab-trash')
    const slots = await readdir(trash)
    expect(slots).toHaveLength(1)
    expect(await readFile(join(trash, slots[0], 'alpha', STAMP_FILE), 'utf8')).toBe(stamp)
  }
)

it.each(['foreign', 'edited'] as const)(
  'preserves a %s Grok copy until explicit replacement, then trashes the old copy',
  async (stateBefore) => {
    const state = defaultState()
    const id = `space:${state.spaces[0].id}:grok`
    const dir = join(paths.strictHome(state.spaces[0].id), '.agents/skills')
    const { api } = placementService(
      () => state,
      async () => ({}),
      () => {}
    )
    if (stateBefore === 'edited') await api.placeSkill('alpha', id, false)
    await mkdir(join(dir, 'alpha'), { recursive: true })
    await writeFile(join(dir, 'alpha/SKILL.md'), 'My copy')
    expect(await api.placeSkill('alpha', id, false)).toMatchObject({ state: stateBefore })
    expect(await api.removeSkill('alpha', id)).toMatchObject({ state: stateBefore })
    expect(await readFile(join(dir, 'alpha/SKILL.md'), 'utf8')).toBe('My copy')
    expect(await api.placeSkill('alpha', id, true)).toMatchObject({ state: 'current' })
    const trash = join(dir, '../.molylab-trash')
    const slots = await readdir(trash)
    expect(slots).toHaveLength(1)
    expect(await readFile(join(trash, slots[0], 'alpha/SKILL.md'), 'utf8')).toBe('My copy')
    await writeFile(
      join(paths.skillsLibrary(), 'alpha/SKILL.md'),
      skillMarkdown('alpha', 'Updated library', 'Updated library')
    )
    const target = (await readSkills(state)).scopes
      .flatMap((s) => s.targets)
      .find((t) => t.id === id)
    expect(target?.states.alpha).toBe('outdated')
    expect(await api.refreshSkill('alpha')).toMatchObject({ updated: 1, edited: [], failed: [] })
    expect(await readFile(join(dir, 'alpha/SKILL.md'), 'utf8')).toBe(
      skillMarkdown('alpha', 'Updated library', 'Updated library')
    )
  }
)

it.each([
  ['shared', ['claude/skills', 'agents/skills']],
  ['own', ['config/claude/skills', 'config/codex/skills']]
] as const)(
  'places a skill in every folder the agents of a %s space read, Grok’s included',
  async (mode, dirs) => {
    const state = defaultState()
    const space = state.spaces[0]
    space.configMode = mode
    space.ownConfigDir = mode === 'own' ? join(root, 'config') : null
    const service = placementService(
      () => state,
      async () => ({}),
      () => {}
    )
    const result = await service.placeInSpace(space.id, ['alpha'])
    const placed = [
      ...dirs.map((dir) => join(root, dir)),
      join(paths.strictHome(space.id), '.agents/skills')
    ]
    expect(result).toEqual({ changed: placed.length, skipped: 0, kept: 0, failed: [] })
    for (const dir of placed) expect((await lstat(join(dir, 'alpha'))).isDirectory()).toBe(true)
    if (mode === 'own')
      await expect(lstat(join(root, 'claude/skills/alpha'))).rejects.toMatchObject({
        code: 'ENOENT'
      })
  }
)
