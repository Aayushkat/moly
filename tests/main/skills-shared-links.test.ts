import * as fsPromises from 'node:fs/promises'
import {
  lstat,
  mkdir,
  readdir,
  readlink,
  realpath,
  rename,
  symlink,
  writeFile
} from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { adoptSkill } from '../../src/main/skills/adopt'
import { readSkills } from '../../src/main/skills/screen-data'
import { placeSkill } from '../../src/main/skills/placement'
import { placementService } from '../../src/main/skills/placement-service'
import { STAMP_FILE } from '../../src/main/skills/content-hash'
import { t } from '../../src/renderer/src/strings/t'
import { managedNames } from '../../src/renderer/src/components/skills/view-model'
import { seedLibrary, skillMarkdown, tempRoot, writeSkill } from '../fixtures/skills'
import type { SkillsTarget } from '../../src/shared/types'

vi.mock('node:fs/promises', { spy: true })
vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))

let root: string
const claudeDir = (): string => join(root, 'claude/skills')
const agentsDir = (): string => join(root, 'agents/skills')

async function setup(): Promise<string> {
  root = tempRoot('skills-shared-links')
  vi.stubEnv('MOLY_HOME', root)
  vi.stubEnv('MOLY_CLAUDE_BASE', join(root, 'claude'))
  vi.stubEnv('MOLY_CODEX_BASE', join(root, 'codex'))
  vi.stubEnv('MOLY_AGENTS_BASE', join(root, 'agents'))
  const library = join(root, 'skills')
  await seedLibrary(library, ['alpha'], { description: 'Review code' })
  return library
}

async function base(): Promise<{ claude: SkillsTarget; codex: SkillsTarget }> {
  const [claude, codex] = (await readSkills(defaultState())).scopes[0].targets
  return { claude, codex }
}

async function linkedAlpha(library: string): Promise<void> {
  await placeSkill(library, 'alpha', agentsDir())
  await mkdir(claudeDir(), { recursive: true })
  await symlink('../../agents/skills/alpha', join(claudeDir(), 'alpha'))
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it('uses ~/.agents/skills as Base for Codex and lists skills left in ~/.codex/skills with their path', async () => {
  await setup()
  const old = join(root, 'codex/skills/old')
  await writeSkill(old, 'old', 'Old place')
  await writeSkill(join(root, 'codex/skills/.system/builtin'), 'builtin', 'Bundled')
  const { claude, codex } = await base()
  expect(codex.skillsDir).toBe(agentsDir())
  expect(codex.legacy).toEqual([{ name: 'old', description: 'Old place', path: old, key: 'old' }])
  expect(codex.foreign).toEqual([])
  expect(claude.legacy).toEqual([])
})

it('shows a link into the Codex copy as the same skill on for Claude, with the linked folder state', async () => {
  const library = await setup()
  await linkedAlpha(library)
  let { claude, codex } = await base()
  expect(claude.states.alpha).toBe('current')
  expect(claude.links).toEqual({ alpha: 'codex' })
  expect(claude.foreign).toEqual([])
  expect(codex.links).toEqual({})
  await writeFile(join(agentsDir(), 'alpha/SKILL.md'), skillMarkdown('alpha', 'Changed here'))
  ;({ claude } = await base())
  expect(claude.states.alpha).toBe('edited')
  await placeSkill(library, 'alpha', agentsDir(), { replace: true })
  await writeFile(join(library, 'alpha/SKILL.md'), skillMarkdown('alpha', 'New version'))
  ;({ claude, codex } = await base())
  expect([claude.states.alpha, codex.states.alpha]).toEqual(['outdated', 'outdated'])
})

it('turns Claude off by moving only the link to the trash, and turns it on again with a copy', async () => {
  const library = await setup()
  await linkedAlpha(library)
  const service = placementService(
    defaultState,
    async () => ({}),
    () => {}
  )
  expect(await service.api.removeSkill('alpha', 'base:claude')).toMatchObject({ state: 'absent' })
  await expect(lstat(join(claudeDir(), 'alpha'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect((await lstat(join(agentsDir(), 'alpha/SKILL.md'))).isFile()).toBe(true)
  expect((await lstat(join(agentsDir(), 'alpha', STAMP_FILE))).isFile()).toBe(true)
  const trash = join(root, 'claude/.molylab-trash')
  const [slot] = await readdir(trash)
  expect(await readlink(join(trash, slot, 'alpha'))).toBe('../../agents/skills/alpha')
  expect((await base()).codex.states.alpha).toBe('current')
  await service.api.placeSkill('alpha', 'base:claude', false)
  const placed = await lstat(join(claudeDir(), 'alpha'))
  expect([placed.isDirectory(), placed.isSymbolicLink()]).toEqual([true, false])
})

it('refuses to turn Codex off while Claude links into its copy, and leaves both in place', async () => {
  const library = await setup()
  await linkedAlpha(library)
  const service = placementService(
    defaultState,
    async () => ({}),
    () => {}
  )
  await expect(service.api.removeSkill('alpha', 'base:codex')).rejects.toThrow(
    'Claude uses this copy through a link'
  )
  expect((await lstat(join(agentsDir(), 'alpha/SKILL.md'))).isFile()).toBe(true)
  expect((await base()).claude.states.alpha).toBe('current')
})

it('treats the link as on for Claude when a preset turns the skill on or off', async () => {
  const library = await setup()
  await linkedAlpha(library)
  const service = placementService(
    defaultState,
    async () => ({}),
    () => {}
  )
  await service.api.saveSkillPreset({ id: 'p', name: 'P', skills: ['alpha'] })
  expect(await service.api.applySkillPreset('p', ['base:claude'], true)).toMatchObject({
    changed: 0,
    skipped: 0
  })
  expect((await lstat(join(claudeDir(), 'alpha'))).isSymbolicLink()).toBe(true)
  expect(await service.api.applySkillPreset('p', ['base:claude'], false)).toMatchObject({
    changed: 1,
    skipped: 0
  })
  await expect(lstat(join(claudeDir(), 'alpha'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect((await base()).codex.states.alpha).toBe('current')
})

it('keeps links elsewhere and dangling links as not managed, read through the link and never added', async () => {
  const library = await setup()
  const elsewhere = join(root, 'repo/.claude/skills/ext')
  await writeSkill(elsewhere, 'ext', 'Lives in a repository')
  await mkdir(claudeDir(), { recursive: true })
  await symlink(elsewhere, join(claudeDir(), 'ext'))
  await symlink(join(root, 'missing'), join(claudeDir(), 'gone'))
  const { claude } = await base()
  expect(claude.foreign).toEqual([
    {
      name: 'ext',
      description: 'Lives in a repository',
      path: join(claudeDir(), 'ext'),
      link: elsewhere
    },
    { name: 'gone', description: '', path: join(claudeDir(), 'gone'), link: join(root, 'missing') }
  ])
  for (const key of ['ext', 'gone'])
    await expect(
      adoptSkill(
        library,
        claudeDir(),
        key,
        [claudeDir()],
        () => [],
        () => undefined,
        () => 'claude'
      )
    ).rejects.toThrow()
})

async function suite(): Promise<string> {
  const kit = join(claudeDir(), 'kit')
  await mkdir(join(kit, '.git'), { recursive: true })
  await writeSkill(kit, 'kit', 'Router')
  for (const name of ['one', 'two']) {
    await writeSkill(join(kit, name), name, `Suite ${name}`)
    await writeSkill(join(kit, name, 'deep'), `${name}-deep`, 'Nested deeper')
    await mkdir(join(claudeDir(), name), { recursive: true })
    await symlink(join(kit, name, 'SKILL.md'), join(claudeDir(), name, 'SKILL.md'))
  }
  await symlink('one', join(kit, 'alias'))
  return kit
}

it('shows a git suite and its linked top-level folders as one read-only row', async () => {
  const library = await setup()
  const kit = await suite()
  const { claude } = await base()
  expect(claude.suites).toEqual([{ name: 'kit', path: kit, count: 3 }])
  expect(claude.foreign).toEqual([])
  for (const key of ['kit', 'kit/one', 'one'])
    await expect(
      adoptSkill(
        library,
        claudeDir(),
        key,
        [claudeDir()],
        () => [],
        () => undefined,
        () => 'claude'
      )
    ).rejects.toThrow()
})

// Only the pack size count lists names inside a suite; it never searches or hashes one.
it("never searches or hashes a self-updating suite and reads only its skills' SKILL.md", async () => {
  await setup()
  const kit = await suite()
  const real = await realpath(kit)
  const directories = vi.spyOn(fsPromises, 'readdir')
  const files = vi.spyOn(fsPromises, 'readFile')
  directories.mockClear()
  files.mockClear()
  await readSkills(defaultState())
  const searched = directories.mock.calls
    .filter(([, options]) => typeof options === 'object' && options?.withFileTypes === true)
    .map(([dir]) => String(dir))
  expect(searched).toContain(kit)
  expect(searched.filter((dir) => dir.startsWith(`${kit}/`))).toEqual([])
  const read = files.mock.calls
    .map(([file]) => String(file))
    .filter((file) => file.startsWith(`${kit}/`) || file.startsWith(`${real}/`))
  expect(read.map((file) => file.replace(real, kit)).sort()).toEqual(
    ['SKILL.md', 'one/SKILL.md', 'two/SKILL.md'].map((file) => join(kit, file))
  )
})

it('groups synced skills once with their copy count and keeps them out of the library', async () => {
  const library = await setup()
  const synced = join(claudeDir(), 'synced')
  for (const account of ['a1', 'a2', 'a3']) {
    await writeSkill(join(synced, account, 'docs'), 'docs', 'Shared docs')
    await writeFile(join(synced, account, 'manifest.json'), '{}')
  }
  await writeSkill(join(synced, 'a1', 'pdf'), 'pdf', 'Read PDFs')
  await writeFile(join(synced, '.bucket-a1'), '')
  const { claude } = await base()
  expect(claude.synced).toEqual([
    {
      name: 'docs',
      description: 'Shared docs',
      path: join(synced, 'a1/docs'),
      key: 'a1/docs',
      copies: 3
    },
    {
      name: 'pdf',
      description: 'Read PDFs',
      path: join(synced, 'a1/pdf'),
      key: 'a1/pdf',
      copies: 1
    }
  ])
  expect(claude.foreign).toEqual([])
  await expect(
    adoptSkill(
      library,
      claudeDir(),
      'synced/a1/docs',
      [claudeDir()],
      () => [],
      () => undefined,
      () => 'claude'
    )
  ).rejects.toThrow()
})

it('lists a Codex synced folder as not managed and adopts it without stamping Claude synced', async () => {
  await setup()
  await writeSkill(join(agentsDir(), 'synced/group/docs'), 'docs', 'Same docs')
  await writeSkill(join(claudeDir(), 'synced/a1/docs'), 'docs', 'Same docs')
  const { claude, codex } = await base()
  expect(codex.synced).toEqual([])
  expect(codex.foreign).toEqual([
    expect.objectContaining({ name: 'docs', path: join(agentsDir(), 'synced/group/docs') })
  ])
  expect(claude.synced.map((skill) => skill.name)).toEqual(['docs'])
  const key = 'synced/group/docs'
  expect(await service().api.adoptSkill('base:codex', key)).toMatchObject({
    kind: 'adopted',
    name: 'docs',
    placements: [join(agentsDir(), key)]
  })
  await expect(lstat(join(claudeDir(), 'synced/a1/docs', STAMP_FILE))).rejects.toMatchObject({
    code: 'ENOENT'
  })
})

async function linkedSkillsFolder(): Promise<void> {
  await writeSkill(join(agentsDir(), 'synced/a1/docs'), 'docs', 'Shared docs')
  await mkdir(join(root, 'claude'), { recursive: true })
  await symlink('../agents/skills', claudeDir())
}

it('keeps Claude synced skills synced in Codex when ~/.claude/skills links to the Codex folder', async () => {
  await setup()
  await linkedSkillsFolder()
  const { claude, codex } = await base()
  expect(codex.foreign).toEqual([])
  expect(codex.synced.map((skill) => skill.name)).toEqual(['docs'])
  expect(claude.synced.map((skill) => skill.name)).toEqual(['docs'])
})

it('refuses to adopt or replace a skill inside Claude synced reached through a linked folder', async () => {
  await seedLibrary(await setup(), ['docs'], { description: 'Library docs' })
  await linkedSkillsFolder()
  const key = 'synced/a1/docs'
  for (const id of ['base:codex', 'base:claude'])
    await expect(service().api.adoptSkill(id, key)).rejects.toThrow(t('skills.adoptUnavailable'))
  await expect(service().api.replaceForeignSkill('base:codex', key)).rejects.toThrow(
    t('skills.adoptUnavailable')
  )
  await expect(lstat(join(agentsDir(), key, STAMP_FILE))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('replaces a Codex synced folder skill with the library copy after the existing-library decision', async () => {
  await setup()
  await writeSkill(join(agentsDir(), 'synced/group/alpha'), 'alpha', 'Other alpha')
  const key = 'synced/group/alpha'
  expect(await service().api.adoptSkill('base:codex', key)).toEqual({
    kind: 'exists',
    name: 'alpha'
  })
  expect(await service().api.replaceForeignSkill('base:codex', key)).toMatchObject({
    state: 'current',
    path: join(agentsDir(), key)
  })
})

it('counts a linked skill, a suite and synced copies once on the Base page', async () => {
  const library = await setup()
  await linkedAlpha(library)
  await suite()
  for (const account of ['a1', 'a2', 'a3'])
    await writeSkill(join(claudeDir(), 'synced', account, 'docs'), 'docs', 'Shared docs')
  const scope = (await readSkills(defaultState())).scopes[0]
  expect([...managedNames(scope.targets)]).toEqual(['alpha'])
  const rows = scope.targets.flatMap((target) => [
    ...target.foreign.map((skill) => skill.name),
    ...target.suites.map((suite) => suite.name),
    ...target.synced.map((skill) => skill.name),
    ...target.legacy.map((skill) => skill.name)
  ])
  expect(rows).toEqual(['kit', 'docs'])
})

const service = (): ReturnType<typeof placementService> => {
  const state = defaultState()
  return placementService(
    () => state,
    async () => ({}),
    () => {}
  )
}

it('removes a skill from the library by moving the link to the trash before the copy it points at', async () => {
  const library = await setup()
  await linkedAlpha(library)
  const moves = vi.mocked(fsPromises.rename)
  moves.mockClear()
  await service().api.removeLibrarySkills(['alpha'])
  expect(moves.mock.calls.slice(0, 3).map(([from]) => String(from))).toEqual([
    join(claudeDir(), 'alpha'),
    join(agentsDir(), 'alpha'),
    join(library, 'alpha')
  ])
  for (const path of [join(claudeDir(), 'alpha'), join(agentsDir(), 'alpha')])
    await expect(lstat(path)).rejects.toMatchObject({ code: 'ENOENT' })
  const trash = join(root, 'claude/.molylab-trash')
  const [slot] = await readdir(trash)
  expect(await readlink(join(trash, slot, 'alpha'))).toBe('../../agents/skills/alpha')
})

it('turns a preset off for both vendors in one pass whatever order the targets come in', async () => {
  const library = await setup()
  await linkedAlpha(library)
  const { api } = service()
  await api.saveSkillPreset({ id: 'p', name: 'P', skills: ['alpha'] })
  expect(await api.applySkillPreset('p', ['base:codex', 'base:claude'], false)).toEqual({
    changed: 2,
    skipped: 0,
    kept: 0,
    failed: []
  })
  for (const path of [join(claudeDir(), 'alpha'), join(agentsDir(), 'alpha')])
    await expect(lstat(path)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('adopts a skill without reporting another target linking to the same folder as different', async () => {
  const library = await setup()
  await writeSkill(join(agentsDir(), 'gamma'), 'gamma', 'Mine')
  await mkdir(claudeDir(), { recursive: true })
  await symlink('../../agents/skills/gamma', join(claudeDir(), 'gamma'))
  expect(await service().api.adoptSkill('base:codex', 'gamma')).toMatchObject({
    kind: 'adopted',
    placements: [join(agentsDir(), 'gamma')],
    different: [],
    failed: []
  })
  expect((await lstat(join(library, 'gamma/SKILL.md'))).isFile()).toBe(true)
})

it('lists a link under another name as not managed and refuses to turn its target off', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', agentsDir())
  await mkdir(claudeDir(), { recursive: true })
  await symlink('../../agents/skills/alpha', join(claudeDir(), 'beta'))
  const { claude } = await base()
  expect(claude.states.alpha).toBe('absent')
  expect(claude.links).toEqual({})
  expect(claude.foreign).toEqual([
    {
      name: 'beta',
      description: 'Review code',
      path: join(claudeDir(), 'beta'),
      link: join(agentsDir(), 'alpha')
    }
  ])
  await expect(service().api.removeSkill('alpha', 'base:codex')).rejects.toThrow(
    'Claude uses this copy through a link'
  )
  await expect(service().api.removeLibrarySkills(['alpha'])).rejects.toThrow(
    'Claude uses this copy through a link'
  )
  for (const folder of [join(agentsDir(), 'alpha'), join(library, 'alpha')])
    expect((await lstat(join(folder, 'SKILL.md'))).isFile()).toBe(true)
})

it('counts a link to a copy whose folder is named differently from its skill as that skill', async () => {
  const library = await setup()
  await placeSkill(library, 'alpha', agentsDir())
  await rename(join(agentsDir(), 'alpha'), join(agentsDir(), 'alpha-v1'))
  await mkdir(claudeDir(), { recursive: true })
  await symlink('../../agents/skills/alpha-v1', join(claudeDir(), 'alpha'))
  const { claude } = await base()
  expect(claude.states.alpha).toBe('current')
  expect(claude.links).toEqual({ alpha: 'codex' })
  expect(claude.foreign).toEqual([])
})

it('lists a folder named synced that has its own SKILL.md as an ordinary skill', async () => {
  await setup()
  const folder = join(claudeDir(), 'synced')
  await writeSkill(folder, 'synced', 'My own')
  const { claude } = await base()
  expect(claude.synced).toEqual([])
  expect(claude.foreign).toEqual([
    expect.objectContaining({ name: 'synced', path: folder, key: 'synced' })
  ])
})

it('counts the root skill of a git suite and keeps a git folder with only a root SKILL.md ordinary', async () => {
  await setup()
  const kit = await suite()
  const lone = join(claudeDir(), 'lone')
  await writeSkill(lone, 'lone', 'Only root')
  await mkdir(join(lone, '.git'))
  const { claude } = await base()
  expect(claude.suites).toEqual([{ name: 'kit', path: kit, count: 3 }])
  expect(claude.foreign).toEqual([expect.objectContaining({ name: 'lone', path: lone })])
})
