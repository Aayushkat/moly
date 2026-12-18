import * as fsPromises from 'node:fs/promises'
import { lstat, mkdir, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { forgetPackSizes, readSkillPacks } from '../../../src/main/skills/pack-scan'
import { assignSkills } from '../../../src/main/skills/packs'
import { writeLibraryIndex } from '../../../src/main/skills/library-index'
import { estimateTokens, SKILL_TOKEN_OVERHEAD } from '../../../src/shared/skill-tokens'
import type { SkillPack } from '../../../src/shared/types'
import { skillsScanCache } from '../../../src/main/skills/scan-cache'
import { skillMarkdown, tempRoot } from '../../fixtures/skills'

vi.mock('node:fs/promises', { spy: true })
vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))

afterEach(() => {
  vi.restoreAllMocks()
})

interface Fixture {
  root: string
  claude: string
  agents: string
  put(path: string, text: string): Promise<number>
  skill(folder: string, name: string, description?: string): Promise<number>
  link(path: string, target: string): Promise<void>
}

function fixture(): Fixture {
  const root = tempRoot('skill-packs')
  const put = async (path: string, text: string): Promise<number> => {
    const file = join(root, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, text)
    return Buffer.byteLength(text)
  }
  return {
    root,
    claude: join(root, 'claude'),
    agents: join(root, 'agents'),
    put,
    skill: (folder, name, description = 'Test') =>
      put(join(folder, 'SKILL.md'), skillMarkdown(name, description)),
    async link(path, target) {
      await mkdir(dirname(join(root, path)), { recursive: true })
      await symlink(target, join(root, path))
    }
  }
}

const scan = (f: Fixture): Promise<{ packs: SkillPack[]; errors: string[] }> =>
  readSkillPacks({ claude: f.claude, agents: f.agents, library: join(f.root, 'library') })

const read = async (f: Fixture): Promise<SkillPack[]> => (await scan(f)).packs

const packOf = (packs: SkillPack[], id: string): SkillPack => {
  const pack = packs.find((candidate) => candidate.id === id)
  if (!pack) throw new Error(`no pack ${id} in ${packs.map((p) => p.id).join(', ')}`)
  return pack
}

const names = (pack: SkillPack): string[] => pack.skills.map((skill) => skill.name)

async function plugins(f: Fixture, registry: Record<string, unknown[]>): Promise<void> {
  await f.put(
    'claude/plugins/installed_plugins.json',
    JSON.stringify({ version: 2, plugins: registry })
  )
}

it('estimates a skill as name and description length over four plus a fixed overhead', () => {
  expect(estimateTokens('abcd', 'efghijkl')).toBe(3 + SKILL_TOKEN_OVERHEAD)
  expect(estimateTokens('ab', 'c')).toBe(1 + SKILL_TOKEN_OVERHEAD)
})

it('reads a Claude plugin from its active cached version and counts the other versions as old', async () => {
  const f = fixture()
  const cache = 'claude/plugins/cache/market/mem'
  let active = 0
  active += await f.skill(`${cache}/3.0.0/skills/recall`, 'recall', 'Recall memories')
  active += await f.skill(`${cache}/3.0.0/skills/store`, 'store', 'Store memories')
  active += await f.put(`${cache}/3.0.0/hooks/hook.js`, 'run()')
  let old = 0
  for (const version of ['1.0.0', '2.0.0']) {
    old += await f.skill(`${cache}/${version}/skills/recall`, 'recall', 'Recall')
    old += await f.put(`${cache}/${version}/node_modules/dep/index.js`, 'x'.repeat(100))
  }
  await plugins(f, {
    'mem@market': [{ scope: 'user', installPath: '/elsewhere/mem/3.0.0', version: '3.0.0' }]
  })
  const pack = packOf(await read(f), 'plugin:mem@market')
  expect(pack).toMatchObject({
    kind: 'plugin',
    name: 'mem',
    source: 'mem@market',
    size: active,
    oldVersionsSize: old
  })
  expect(pack.skills).toEqual([
    {
      name: 'recall',
      description: 'Recall memories',
      path: join(f.claude, `plugins/cache/market/mem/3.0.0/skills/recall`),
      size: Buffer.byteLength(skillMarkdown('recall', 'Recall memories')),
      estimatedTokens: estimateTokens('recall', 'Recall memories'),
      installedAt: pack.installedAt
    },
    expect.objectContaining({ name: 'store' })
  ])
})

it('counts a cached version another install still uses in the pack size, never as old', async () => {
  const f = fixture()
  const cache = 'claude/plugins/cache/market/tools'
  const active = await f.skill(`${cache}/2.0.0/skills/lint`, 'lint')
  const pinned = await f.skill(`${cache}/1.0.0/skills/lint`, 'lint')
  const stale = await f.skill(`${cache}/0.1.0/skills/lint`, 'lint')
  await plugins(f, {
    'tools@market': [
      { scope: 'project', projectPath: '/repo', installPath: '/x', version: '1.0.0' },
      { scope: 'user', installPath: '/x', version: '2.0.0' }
    ]
  })
  const pack = packOf(await read(f), 'plugin:tools@market')
  expect(pack).toMatchObject({ size: active + pinned, oldVersionsSize: stale })
  expect(pack.skills[0].path).toContain('/2.0.0/')
})

it('makes one pack per skills.sh source repository, with its links from the Claude folder', async () => {
  const f = fixture()
  const ponder = await f.skill('agents/skills/ponder', 'ponder')
  const polish = await f.skill('agents/skills/polish', 'polish')
  await f.skill('agents/skills/motion', 'motion')
  await f.link('claude/skills/ponder', '../../agents/skills/ponder')
  await f.put(
    'agents/.skill-lock.json',
    JSON.stringify({
      version: 3,
      skills: {
        ponder: { source: 'owner/ponder', sourceType: 'github' },
        polish: { source: 'owner/ponder', sourceType: 'github' },
        motion: { source: 'emil/skills', sourceType: 'github' }
      }
    })
  )
  const packs = await read(f)
  expect(packOf(packs, 'skillssh:owner/ponder')).toMatchObject({
    kind: 'skillssh',
    name: 'owner/ponder',
    source: 'owner/ponder',
    size: ponder + polish,
    oldVersionsSize: 0
  })
  expect(names(packOf(packs, 'skillssh:owner/ponder'))).toEqual(['polish', 'ponder'])
  expect(names(packOf(packs, 'skillssh:emil/skills'))).toEqual(['motion'])
  expect(packs.flatMap(names).filter((name) => name === 'ponder')).toHaveLength(1)
})

it('makes a self-updating git suite one pack, with the top-level folders that link into it', async () => {
  const f = fixture()
  let size = await f.skill('claude/skills/devkit', 'devkit', 'Suite root')
  size += await f.skill('claude/skills/devkit/browse', 'browse', 'Browse the web')
  size += await f.skill('claude/skills/devkit/qa', 'qa', 'Test the app')
  size += await f.put('claude/skills/devkit/.git/HEAD', 'ref: refs/heads/main\n')
  size += await f.put('claude/skills/devkit/node_modules/dep/index.js', 'x'.repeat(50))
  await mkdir(join(f.claude, 'skills/browse'), { recursive: true })
  await f.link('claude/skills/browse/SKILL.md', '../devkit/browse/SKILL.md')
  const packs = await read(f)
  expect(packOf(packs, `suite:${join(f.claude, 'skills/devkit')}`)).toMatchObject({
    kind: 'suite',
    name: 'devkit',
    source: join(f.claude, 'skills/devkit'),
    size,
    oldVersionsSize: 0
  })
  expect(names(packOf(packs, `suite:${join(f.claude, 'skills/devkit')}`))).toEqual([
    'browse',
    'devkit',
    'qa'
  ])
  expect(packs.flatMap(names).filter((name) => name === 'browse')).toHaveLength(1)
})

it('counts a suite behind a linked skills folder once', async () => {
  const f = fixture()
  await f.skill('agents/skills/devkit', 'devkit')
  await f.skill('agents/skills/devkit/browse', 'browse')
  await f.put('agents/skills/devkit/.git/HEAD', 'ref: refs/heads/main\n')
  await mkdir(f.claude, { recursive: true })
  await f.link('claude/skills', join(f.agents, 'skills'))
  const packs = await read(f)
  expect(packs.filter((pack) => pack.kind === 'suite')).toHaveLength(1)
  expect(packs.flatMap(names).filter((name) => name === 'browse')).toHaveLength(1)
})

it('leaves a synced/ folder under the agents skills as ordinary skills', async () => {
  const f = fixture()
  await f.skill('agents/skills/synced/group/docs', 'docs')
  const packs = await read(f)
  expect(packs.some((pack) => pack.kind === 'synced')).toBe(false)
  expect(packs.flatMap((pack) => pack.skills.map((skill) => skill.name))).toEqual(['docs'])
})

it('makes one "Synced by Claude" pack when the Claude skills folder links to the agents skills', async () => {
  const f = fixture()
  await f.skill('agents/skills/synced/one/docs', 'docs')
  await mkdir(f.claude, { recursive: true })
  await f.link('claude/skills', join(f.agents, 'skills'))
  const packs = await read(f)
  expect(packs.filter((pack) => pack.kind === 'synced')).toHaveLength(1)
  expect(packs.flatMap(names)).toEqual(['docs'])
})

it('makes synced/ one "Synced by Claude" pack that counts a skill in several accounts once', async () => {
  const f = fixture()
  let size = await f.skill('claude/skills/synced/one/notes', 'notes')
  size += await f.skill('claude/skills/synced/two/notes', 'notes')
  size += await f.skill('claude/skills/synced/two/plan', 'plan')
  const pack = packOf(await read(f), 'synced')
  expect(pack).toMatchObject({
    kind: 'synced',
    name: 'Synced by Claude',
    source: join(f.claude, 'skills/synced'),
    size
  })
  expect(names(pack)).toEqual(['notes', 'plan'])
})

it('groups three or more remaining skills by name prefix and leaves the rest as single skills', async () => {
  const f = fixture()
  let family = 0
  for (const name of ['ark-auth', 'ark-chat', 'ark-deploy']) {
    family += await f.skill(`claude/skills/${name}`, name)
  }
  await f.skill('claude/skills/web-a', 'web-a')
  await f.skill('claude/skills/web-b', 'web-b')
  await f.skill('agents/skills/lone', 'lone')
  const packs = await read(f)
  expect(packOf(packs, 'family:ark')).toMatchObject({
    kind: 'family',
    name: 'ark',
    source: 'ark-*',
    size: family
  })
  expect(names(packOf(packs, 'family:ark'))).toEqual(['ark-auth', 'ark-chat', 'ark-deploy'])
  expect(packOf(packs, 'single')).toMatchObject({ kind: 'single', name: 'Single skills' })
  expect(names(packOf(packs, 'single'))).toEqual(['lone', 'web-a', 'web-b'])
  expect(packs.map((pack) => pack.id)).not.toContain('family:web')
})

it('counts a skill linked from two folders once, at its real folder', async () => {
  const f = fixture()
  const size = await f.skill('agents/skills/shared', 'shared')
  await f.link('claude/skills/shared', '../../agents/skills/shared')
  const pack = packOf(await read(f), 'single')
  expect(pack.skills).toEqual([
    expect.objectContaining({ name: 'shared', path: join(f.agents, 'skills/shared'), size })
  ])
  expect(pack.size).toBe(size)
})

it('never follows a link out of the scanned folders and never reads a file over 4 MiB', async () => {
  const f = fixture()
  await f.skill('outside/far', 'far', 'Secret description')
  await f.link('claude/skills/far', join(f.root, 'outside/far'))
  await mkdir(join(f.claude, 'skills/near'), { recursive: true })
  await f.link('claude/skills/near/SKILL.md', join(f.root, 'outside/far/SKILL.md'))
  await f.put(
    'claude/skills/huge/SKILL.md',
    `${skillMarkdown('huge')}\n${'x'.repeat(4 * 1024 * 1024)}`
  )
  const readFile = vi.mocked(fsPromises.readFile)
  const packs = await read(f)
  const read_ = readFile.mock.calls.map(([path]) => String(path))
  expect(read_.filter((path) => path.includes('outside'))).toEqual([])
  expect(read_.filter((path) => path.includes('huge'))).toEqual([])
  const skills = packs.flatMap((pack) => pack.skills)
  expect(skills.find((skill) => skill.name === 'far')).toMatchObject({ description: '', size: 0 })
  expect(skills.find((skill) => skill.name === 'huge')).toMatchObject({
    description: '',
    error: expect.stringContaining('4 MiB')
  })
  expect(skills.map((skill) => skill.description)).not.toContain('Secret description')
})

it('keeps the error of a skill whose SKILL.md cannot be read', async () => {
  const f = fixture()
  await f.put('claude/skills/broken/SKILL.md', 'no frontmatter')
  const [skill] = packOf(await read(f), 'single').skills
  expect(skill).toMatchObject({ name: 'broken', description: '', error: expect.any(String) })
})

it('reports an unreadable plugin registry or skills.sh lock beside the packs it could still read', async () => {
  const f = fixture()
  await f.skill('claude/plugins/cache/market/mem/1.0.0/skills/recall', 'recall')
  await f.put('claude/plugins/installed_plugins.json', '{ broken')
  await f.skill('agents/skills/ponder', 'ponder')
  await f.put('agents/.skill-lock.json', '[]')
  const { packs, errors } = await scan(f)
  expect(errors).toEqual([
    expect.stringContaining('installed_plugins.json'),
    expect.stringContaining('.skill-lock.json')
  ])
  expect(packs.map((pack) => pack.id)).toEqual(['single'])
  expect(names(packOf(packs, 'single'))).toEqual(['ponder'])
})

it('sizes an unchanged pack folder once and again after its top level changes', async () => {
  const f = fixture()
  const suite = 'claude/skills/kit'
  let size = await f.skill(`${suite}/one`, 'one')
  size += await f.put(`${suite}/.git/HEAD`, 'ref: refs/heads/main\n')
  size += await f.put(`${suite}/node_modules/dep/index.js`, 'x'.repeat(50))
  const id = `suite:${join(f.claude, 'skills/kit')}`
  expect(packOf(await read(f), id).size).toBe(size)
  const directories = vi.mocked(fsPromises.readdir)
  directories.mockClear()
  expect(packOf(await read(f), id).size).toBe(size)
  const walked = directories.mock.calls.map(([dir]) => String(dir))
  expect(walked.filter((dir) => dir.includes('node_modules'))).toEqual([])
  size += await f.put(`${suite}/.git/ORIG_HEAD`, 'abc\n')
  expect(packOf(await read(f), id).size).toBe(size)
})

it('measures a pack folder again after the Skills screen opens', async () => {
  const f = fixture()
  await f.skill('claude/skills/kit/one', 'one')
  await f.put('claude/skills/kit/.git/HEAD', 'ref: refs/heads/main\n')
  await f.put('claude/skills/kit/data/deep/file.txt', 'x')
  const id = `suite:${join(f.claude, 'skills/kit')}`
  const cache = skillsScanCache({
    file: () => join(f.root, 'scan.json'),
    scan: async () => ({
      skills: [],
      scopes: [],
      presets: [],
      skillFlows: [],
      packs: await read(f),
      packErrors: []
    }),
    onOpen: forgetPackSizes
  })
  const before = packOf((await cache.refresh()).packs, id).size
  await f.put('claude/skills/kit/data/deep/file.txt', 'x'.repeat(40))
  await cache.cached()
  expect(packOf((await cache.refresh()).packs, id).size).toBe(before + 39)
})

it('assigns each real folder once, to its skills.sh source or the remaining skills', () => {
  const at = (
    path: string,
    real: string | null
  ): { path: string; skillsDir: string; real: string | null } => ({
    path,
    skillsDir: '/skills',
    real
  })
  const { bySource, remaining } = assignSkills(
    [
      at('/skills/own', '/real/own'),
      at('/skills/linked', '/real/own'),
      at('/skills/plugin', '/real/plugin'),
      at('/skills/ponder', '/real/ponder'),
      at('/skills/far', null),
      at('/skills/near', null)
    ],
    new Set(['/real/plugin']),
    new Map([['/real/ponder', 'owner/ponder']])
  )
  expect([...bySource]).toEqual([['owner/ponder', [at('/skills/ponder', '/real/ponder')]]])
  expect(remaining.map(({ path }) => path)).toEqual(['/skills/own', '/skills/far', '/skills/near'])
})

it('finds no packs when nothing is installed', async () => {
  expect(await scan(fixture())).toEqual({ packs: [], errors: [] })
})

it('dates a pack by the creation time of its folders', async () => {
  const f = fixture()
  await f.skill('claude/skills/alpha', 'alpha')
  await f.skill('agents/skills/beta', 'beta')
  const [pack] = await read(f)
  expect(pack.installedAt).toBeGreaterThan(Date.now() - 60_000)
  expect(pack.installedAt).toBeLessThanOrEqual(Date.now())
})

it('dates a plugin by its cache folder and a suite by its own folder', async () => {
  const f = fixture()
  await f.skill('claude/plugins/cache/market/mem/1.0.0/skills/recall', 'recall')
  await plugins(f, {
    'mem@market': [{ scope: 'user', installPath: '/elsewhere/mem/1.0.0', version: '1.0.0' }]
  })
  await f.skill('claude/skills/kit/one', 'one')
  await f.put('claude/skills/kit/.git/HEAD', 'ref: refs/heads/main\n')
  const packs = await read(f)
  const born = async (path: string): Promise<number> =>
    (await lstat(join(f.root, path))).birthtimeMs
  expect(packOf(packs, 'plugin:mem@market').installedAt).toBe(
    await born('claude/plugins/cache/market/mem')
  )
  expect(packOf(packs, `suite:${join(f.claude, 'skills/kit')}`).installedAt).toBe(
    await born('claude/skills/kit')
  )
})

it('dates a copy Moly stamped by its library entry when that is earlier, and each skill by its folder', async () => {
  const f = fixture()
  await f.skill('claude/skills/alpha', 'alpha')
  await f.put(
    'claude/skills/alpha/.molylab-skill.json',
    JSON.stringify({ name: 'alpha', libraryHash: 'a', contentHash: 'a' })
  )
  await f.skill('claude/skills/beta', 'beta')
  const library = join(f.root, 'library')
  const added = '2026-01-01T00:00:00.000Z'
  await writeLibraryIndex(library, {
    version: 1,
    skills: {
      alpha: { source: { kind: 'folder', path: '/source' }, hash: 'a', tags: [], addedAt: added }
    }
  })
  const { packs } = await readSkillPacks({ claude: f.claude, agents: f.agents, library })
  const beta = (await lstat(join(f.claude, 'skills/beta'))).birthtimeMs
  expect(packs[0].skills.map((skill) => [skill.name, skill.installedAt])).toEqual([
    ['alpha', Date.parse(added)],
    ['beta', beta]
  ])
  expect(packs[0].skills.map((skill) => skill.fromLibrary)).toEqual([true, undefined])
  expect(packs[0].installedAt).toBe(Date.parse(added))
})
