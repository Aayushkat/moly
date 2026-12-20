import * as fsPromises from 'node:fs/promises'
import { mkdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../../src/main/store'
import { adoptSkill } from '../../../src/main/skills/adopt'
import { readSkills } from '../../../src/main/skills/screen-data'
import { readLibraryIndex, writeLibraryIndex } from '../../../src/main/skills/library-index'
import { t } from '../../../src/renderer/src/strings/t'
import { estimateTokens } from '../../../src/shared/skill-tokens'
import { removeSkill, placeSkill } from '../../../src/main/skills/placement'
import { tempRoot, skillMarkdown, seedLibrary } from '../../fixtures/skills'
vi.mock('node:fs/promises', { spy: true })
vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
let root: string
async function setup(): Promise<string> {
  root = tempRoot('skills-screen')
  vi.stubEnv('MOLY_HOME', root)
  vi.stubEnv('MOLY_CLAUDE_BASE', join(root, 'claude'))
  vi.stubEnv('MOLY_AGENTS_BASE', join(root, 'agents'))
  const library = join(root, 'skills')
  await seedLibrary(library, ['alpha'], {
    description: 'Review code',
    body: 'Body',
    tags: ['quality']
  })
  return library
}
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})
it('reads library metadata and fresh placement states, with All spaces, own, shared and project scopes', async () => {
  const library = await setup()
  const state = defaultState()
  const own = structuredClone(state.spaces[0])
  own.configMode = 'own'
  own.id = 'own'
  own.name = 'Own'
  own.ownConfigDir = join(root, 'own')
  state.spaces.push(own)
  state.projects.push({
    slug: 'project',
    secrets: [],
    overrides: {},
    id: 'project',
    name: 'Project',
    repoPath: join(root, 'repo'),
    spaceId: own.id
  })
  await writeFile(join(library, 'alpha', 'big.bin'), Buffer.alloc(4096))
  await placeSkill(library, 'alpha', join(root, 'claude/skills'))
  const data = await readSkills(state)
  expect(data.skills).toEqual([
    {
      name: 'alpha',
      description: 'Review code',
      tags: ['quality'],
      size: (await stat(join(library, 'alpha', 'SKILL.md'))).size + 4096,
      source: { kind: 'folder', path: '/source' },
      addedAt: 'today',
      sessionTokens: estimateTokens('alpha', 'Review code')
    }
  ])
  expect(data.scopes.map((s) => s.label)).toEqual([
    'All spaces',
    state.spaces[0].name,
    'Own',
    'Project'
  ])
  expect(data.scopes[0].targets.map((t) => [t.id, t.states.alpha])).toEqual([
    ['base:claude', 'current'],
    ['base:codex', 'absent']
  ])
  expect(data.scopes[1].targets).toEqual([
    expect.objectContaining({
      id: `space:${state.spaces[0].id}:grok`,
      vendor: 'grok',
      skillsDir: join(root, 'homes', state.spaces[0].id, '.agents/skills'),
      states: { alpha: 'absent' }
    })
  ])
  expect(data.scopes[2].targets).toHaveLength(3)
  expect(data.scopes[3].targets.map((t) => t.skillsDir)).toEqual([
    join(root, 'repo/.claude/skills'),
    join(root, 'repo/.agents/skills')
  ])
  await writeFile(join(root, 'claude/skills/alpha/SKILL.md'), 'edited')
  expect((await readSkills(state)).scopes[0].targets[0].states.alpha).toBe('edited')
})
it('lists nested foreign skills and foreign links without following them, including name collisions', async () => {
  await setup()
  const target = join(root, 'claude/skills')
  await mkdir(join(target, 'group/foreign'), { recursive: true })
  await writeFile(join(target, 'group/foreign/SKILL.md'), skillMarkdown('outside', 'External'))
  await symlink(join(root, 'skills/alpha'), join(target, 'alpha'))
  const data = await readSkills(defaultState())
  expect(data.scopes[0].targets[0].states.alpha).toBe('foreign')
  expect(data.scopes[0].targets[0].foreign).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'alpha', path: join(target, 'alpha') }),
      expect.objectContaining({
        name: 'outside',
        description: 'External',
        path: join(target, 'group/foreign')
      })
    ])
  )
})
it('groups the installed skills of Claude and the shared agents folder into packs', async () => {
  await setup()
  await mkdir(join(root, 'agents/skills/lone'), { recursive: true })
  await writeFile(join(root, 'agents/skills/lone/SKILL.md'), skillMarkdown('lone', 'Alone'))
  const data = await readSkills(defaultState())
  expect(data.packs).toEqual([
    expect.objectContaining({
      kind: 'single',
      skills: [expect.objectContaining({ name: 'lone', path: join(root, 'agents/skills/lone') })]
    })
  ])
})
it('still reads the skills when pack detection fails, and reports why', async () => {
  await setup()
  await mkdir(join(root, 'agents'), { recursive: true })
  await writeFile(join(root, 'agents/.skill-lock.json'), '{ broken')
  const lockBroken = await readSkills(defaultState())
  expect(lockBroken.skills.map((skill) => skill.name)).toEqual(['alpha'])
  expect(lockBroken.packErrors).toEqual([expect.stringContaining('.skill-lock.json')])
  const cache = join(root, 'claude/plugins/cache')
  await mkdir(cache, { recursive: true })
  const actual = await vi.importActual<typeof fsPromises>('node:fs/promises')
  vi.mocked(fsPromises.realpath).mockImplementation(async (path) => {
    if (String(path) === cache) throw Object.assign(new Error('denied'), { code: 'EACCES' })
    return actual.realpath(path)
  })
  const denied = await readSkills(defaultState())
  expect(denied.skills.map((skill) => skill.name)).toEqual(['alpha'])
  expect(denied).toMatchObject({ packs: [], packErrors: [expect.stringContaining('EACCES')] })
})
it('returns an empty library and surfaces a damaged index instead of hiding it', async () => {
  const library = await setup()
  await writeLibraryIndex(library, { version: 1, skills: {} })
  expect((await readSkills(defaultState())).skills).toEqual([])
  await writeFile(join(library, '.library.json'), '{')
  await expect(readSkills(defaultState())).rejects.toThrow('damaged')
})
it('isolates unsafe index names before reading outside the library', async () => {
  const library = await setup()
  const index = await readLibraryIndex(library)
  await writeLibraryIndex(library, {
    version: 1,
    skills: {
      ...index.skills,
      '../escape': {
        source: { kind: 'folder', path: '/source' },
        hash: 'x',
        tags: [],
        addedAt: 'today'
      }
    }
  })
  const data = await readSkills(defaultState())
  expect(data.skills).toEqual([
    expect.objectContaining({ name: '../escape', description: '', error: t('skills.invalidName') }),
    expect.objectContaining({ name: 'alpha', description: 'Review code' })
  ])
  expect(data.scopes[0].targets[0].states).toEqual({ alpha: 'absent' })
})

it('refuses a linked library entry before reading its metadata', async () => {
  const library = await setup()
  await rm(join(library, 'alpha'), { recursive: true })
  await mkdir(join(root, 'outside'))
  await writeFile(join(root, 'outside/SKILL.md'), skillMarkdown('outside', 'Outside metadata'))
  await symlink(join(root, 'outside'), join(library, 'alpha'))
  expect((await readSkills(defaultState())).skills[0]).toMatchObject({
    name: 'alpha',
    error: t('skills.folderLinked', { path: join(library, 'alpha') })
  })
})
it('lists a foreign skill whose name matches an object property', async () => {
  await setup()
  const folder = join(root, 'claude/skills/constructor')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'SKILL.md'), skillMarkdown('constructor', 'External'))
  expect((await readSkills(defaultState())).scopes[0].targets[0].foreign).toContainEqual(
    expect.objectContaining({
      name: 'constructor',
      description: 'External',
      path: folder
    })
  )
})
it('shows a clean placement as out of date after the library changes', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', join(root, 'agents/skills'))
  await writeFile(join(library, 'alpha/SKILL.md'), skillMarkdown('alpha', 'Updated library'))
  const data = await readSkills(defaultState())
  expect(data.scopes[0].targets[1].states.alpha).toBe('outdated')
  expect(data.skills[0].description).toBe('Updated library')
})

it.each(['missing frontmatter', 'malformed frontmatter', 'missing folder'])(
  'isolates a library entry with %s from healthy skills and scopes',
  async (damage) => {
    const library = await setup()
    const index = await readLibraryIndex(library)
    index.skills.broken = { ...index.skills.alpha }
    await writeLibraryIndex(library, index)
    if (damage !== 'missing folder') {
      await mkdir(join(library, 'broken'))
      await writeFile(
        join(library, 'broken/SKILL.md'),
        damage === 'missing frontmatter' ? 'no front matter' : '---\nname: [\n---'
      )
    }
    const data = await readSkills(defaultState())
    expect(data.skills[0]).toMatchObject({ name: 'alpha', description: 'Review code' })
    expect(data.skills[1]).toMatchObject({
      name: 'broken',
      addedAt: 'today',
      error: expect.stringContaining(join(library, 'broken'))
    })
    expect(data.skills[1]).not.toHaveProperty('sessionTokens')
    expect(data.scopes[0].targets[0].states.alpha).toBe('absent')
    expect(data.scopes).toHaveLength(2)
  }
)
it.each(['folder', 'index', 'both'])(
  'keeps stamped copies after removing the library %s and drops them after removal',
  async (missing) => {
    const library = await setup()
    const target = join(root, 'claude/skills')
    await placeSkill(library, 'alpha', target)
    if (missing !== 'index') await rm(join(library, 'alpha'), { recursive: true })
    if (missing !== 'folder') await writeLibraryIndex(library, { version: 1, skills: {} })
    const data = await readSkills(defaultState())
    expect(data.scopes[0].targets[0].states.alpha).toBe('current')
    expect(data.scopes[0].targets[0].foreign).toEqual([])
    await removeSkill('alpha', target)
    expect((await readSkills(defaultState())).scopes[0].targets[0].states.alpha).toBeUndefined()
  }
)
it('shows a known copy as outdated while its project folder is missing', async () => {
  const library = await setup()
  const { recordSkillPlacement } = await import('../../../src/main/skills/library-index')
  const state = defaultState()
  const repoPath = join(root, 'unavailable-project')
  state.projects.push({
    id: 'missing',
    slug: 'missing',
    name: 'Missing',
    repoPath,
    spaceId: state.spaces[0].id,
    secrets: [],
    overrides: {}
  })
  await recordSkillPlacement(library, 'alpha', join(repoPath, '.claude/skills'), true)
  const project = (await readSkills(state)).scopes.find((scope) => scope.scope.kind === 'project')
  expect(project?.targets[0].states.alpha).toBe('outdated')
  expect(project?.targets[1].states.alpha).toBe('absent')
})
it('records placements immediately and forgets copies explicitly turned off', async () => {
  const library = await setup()
  const { placementService } = await import('../../../src/main/skills/placement-service')
  const { readLibraryIndex } = await import('../../../src/main/skills/library-index')
  const service = placementService(
    defaultState,
    async () => ({}),
    () => {}
  )
  await service.api.placeSkill('alpha', 'base:claude', false)
  expect((await readLibraryIndex(library)).skills.alpha.placements).toEqual([
    join(root, 'claude/skills')
  ])
  await service.api.removeSkill('alpha', 'base:claude')
  await service.drain()
  expect((await readLibraryIndex(library)).skills.alpha.placements).toEqual([])
  expect((await readSkills(defaultState())).scopes[0].targets[0].states.alpha).toBe('absent')
})

it('shows a manually deleted known copy as absent while its skills folder exists', async () => {
  const library = await setup()
  const { recordSkillPlacement } = await import('../../../src/main/skills/library-index')
  const target = join(root, 'claude/skills')
  await placeSkill(library, 'alpha', target)
  await recordSkillPlacement(library, 'alpha', target, true)
  await rm(join(target, 'alpha'), { recursive: true })
  expect((await readSkills(defaultState())).scopes[0].targets[0].states.alpha).toBe('absent')
})

it.each(['place', 'remove', 'refresh'] as const)(
  'clears previous update failures after a successful %s',
  async (action) => {
    const library = await setup()
    const { placementService } = await import('../../../src/main/skills/placement-service')
    const onChange = vi.fn()
    const service = placementService(defaultState, async () => ({}), onChange)
    await service.api.placeSkill('alpha', 'base:claude', false)
    await rm(join(root, 'claude/skills'), { recursive: true })
    expect((await service.api.updateSkill('alpha')).failed).toHaveLength(1)
    expect((await service.api.readSkillUpdates()).results.alpha.failed).toHaveLength(1)
    if (action === 'place') await service.api.placeSkill('alpha', 'base:claude', false)
    if (action === 'remove') await service.api.removeSkill('alpha', 'base:claude')
    if (action === 'refresh') {
      await placeSkill(library, 'alpha', join(root, 'claude/skills'))
      await service.api.refreshSkill('alpha')
    }
    expect((await service.api.readSkillUpdates()).results.alpha).toBeUndefined()
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ results: {} }))
  }
)

it('groups foreign copies by metadata name and content, then reports a nested adopted copy as current', async () => {
  await setup()
  const a = join(root, 'claude/skills/group/foreign')
  const b = join(root, 'agents/skills/outside')
  for (const folder of [a, b]) {
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'SKILL.md'), skillMarkdown('outside', 'External'))
  }
  const before = (await readSkills(defaultState())).scopes[0].targets
  expect(before[0].foreign[0]).toMatchObject({
    key: 'group/foreign',
    hash: before[1].foreign[0].hash
  })
  await adoptSkill(
    join(root, 'skills'),
    join(root, 'claude/skills'),
    'group/foreign',
    [join(root, 'agents/skills')],
    () => [],
    () => undefined,
    () => 'claude'
  )
  const after = (await readSkills(defaultState())).scopes[0].targets
  expect(after.map((target) => target.states.outside)).toEqual(['current', 'current'])
  expect(after.flatMap((target) => target.foreign)).toEqual([])
})
it('exposes saved presets in their stored order', async () => {
  const library = await setup()
  const index = await readLibraryIndex(library)
  index.presets = [
    { id: 'review', name: 'Review', skills: ['alpha'] },
    { id: 'empty', name: 'Empty', skills: [] }
  ]
  await writeLibraryIndex(library, index)
  expect((await readSkills(defaultState())).presets).toEqual(index.presets)
})

it.each([
  ['group/custom', 'current'],
  ['group/custom', 'edited'],
  ['a/b/c/d/e/custom', 'current'],
  ['a/b/c/d/e/custom', 'edited']
] as const)('lists a %s %s orphan and keeps it managed', async (nested, expected) => {
  const library = await setup()
  const target = join(root, 'claude/skills')
  const folder = join(target, nested)
  await mkdir(dirname(folder), { recursive: true })
  await placeSkill(library, 'alpha', target, { destination: folder })
  if (expected === 'edited') await writeFile(join(folder, 'SKILL.md'), 'my edit')
  await rm(join(library, 'alpha'), { recursive: true })
  await writeLibraryIndex(library, { version: 1, skills: {} })
  const data = await readSkills(defaultState())
  expect(data.scopes[0].targets[0].states.alpha).toBe(expected)
  expect(data.scopes[0].targets[0].foreign).toEqual([])
  if (expected === 'current') {
    expect(await removeSkill('alpha', target)).toMatchObject({ state: 'absent', path: folder })
    expect((await readSkills(defaultState())).scopes[0].targets[0].states.alpha).toBeUndefined()
  }
})

it('turns off a matching copy with a stale stamp without asking for an edit decision', async () => {
  const library = await setup()
  const target = join(root, 'claude/skills')
  await placeSkill(library, 'alpha', target)
  const content = skillMarkdown('alpha', 'Matching')
  await writeFile(join(library, 'alpha/SKILL.md'), content)
  await writeFile(join(target, 'alpha/SKILL.md'), content)
  const { placementService } = await import('../../../src/main/skills/placement-service')
  const service = placementService(
    defaultState,
    async () => ({}),
    () => {}
  )
  expect((await readSkills(defaultState())).scopes[0].targets[0].states.alpha).toBe('current')
  expect(await service.api.removeSkill('alpha', 'base:claude')).toMatchObject({ state: 'absent' })
})

it('discovers stamped copies once per target, reusing nested copies for classification and foreign discovery', async () => {
  const library = await setup()
  const target = join(root, 'claude/skills')
  const folder = join(target, 'group/custom')
  await mkdir(dirname(folder), { recursive: true })
  await placeSkill(library, 'alpha', target, { destination: folder })
  const directories = vi.spyOn(fsPromises, 'readdir')
  directories.mockClear()
  const data = await readSkills(defaultState())
  expect(data.scopes[0].targets[0]).toMatchObject({ states: { alpha: 'current' }, foreign: [] })
  const targets = data.scopes.flatMap((scope) => scope.targets)
  // The pack scan lists the two shared skills folders twice more on its own.
  const packFolders = [target, join(root, 'agents/skills')]
  for (const { skillsDir } of targets)
    expect(directories.mock.calls.filter(([dir]) => dir === skillsDir)).toHaveLength(
      packFolders.includes(skillsDir) ? 5 : 3
    )
})
