import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import * as activity from '../../src/main/skills/activity'
import * as libraryIndex from '../../src/main/skills/library-index'
import { appendSkillActivity, readSkillActivity } from '../../src/main/skills/activity'
import { placementService } from '../../src/main/skills/placement-service'
import { paths } from '../../src/main/paths'
import type { AppState } from '../../src/shared/types'
import { tempRoot, skillMarkdown } from '../fixtures/skills'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
let root: string
async function setup(): Promise<string> {
  root = tempRoot('skills-activity')
  vi.stubEnv('MOLY_HOME', root)
  return paths.skillsLibrary()
}
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})
it('persists one JSON line per change, reads newest first and filters by skill', async () => {
  const library = await setup()
  expect(await readSkillActivity(library)).toEqual([])
  await appendSkillActivity(library, 'alpha', 'added')
  await appendSkillActivity(library, 'beta', 'updated', 'auto-update')
  const session = {
    kind: 'session' as const,
    sessionId: 's',
    spaceId: 'space',
    projectId: 'project',
    taskId: 'task',
    agent: 'claude' as const
  }
  await appendSkillActivity(library, 'alpha', 'turned-on', session)
  const lines = (await readFile(join(library, '.activity.jsonl'), 'utf8')).trim().split('\n')
  expect(lines).toHaveLength(3)
  expect(lines.map((line) => JSON.parse(line))).toEqual([
    { time: expect.any(String), skill: 'alpha', action: 'added', actor: 'user' },
    { time: expect.any(String), skill: 'beta', action: 'updated', actor: 'auto-update' },
    { time: expect.any(String), skill: 'alpha', action: 'turned-on', actor: session }
  ])
  expect((await readSkillActivity(library)).map((entry) => entry.action)).toEqual([
    'turned-on',
    'updated',
    'added'
  ])
  expect((await readSkillActivity(library, 'alpha')).map((entry) => entry.action)).toEqual([
    'turned-on',
    'added'
  ])
})
it('caps the file at 5,000 lines and serializes concurrent appends', async () => {
  const library = await setup()
  await mkdir(library, { recursive: true })
  const entry = { time: '2026-11-14T00:00:00.000Z', skill: 'old', action: 'added', actor: 'user' }
  await writeFile(
    join(library, '.activity.jsonl'),
    `${Array.from({ length: 5000 }, () => JSON.stringify(entry)).join('\n')}\n`
  )
  await Promise.all(['a', 'b', 'c'].map((name) => appendSkillActivity(library, name, 'added')))
  const entries = await readSkillActivity(library)
  expect(entries).toHaveLength(5000)
  expect(entries.slice(0, 3).map((entry) => entry.skill)).toEqual(['c', 'b', 'a'])
  expect(
    (await readFile(join(library, '.activity.jsonl'), 'utf8')).trim().split('\n')
  ).toHaveLength(5000)
})
it('allowlists metadata and rejects content, credential URLs and malformed records', async () => {
  const library = await setup()
  const actor = {
    kind: 'session' as const,
    sessionId: 's',
    spaceId: 'space',
    projectId: null,
    taskId: null,
    agent: 'codex' as const,
    token: 'secret',
    contents: 'private instructions',
    url: 'https://user:password@host/?token=secret'
  }
  await appendSkillActivity(library, 'alpha', 'updated', actor)
  const text = await readFile(join(library, '.activity.jsonl'), 'utf8')
  for (const secret of ['secret', 'private instructions', 'password', 'https://'])
    expect(text).not.toContain(secret)
  await expect(
    appendSkillActivity(library, 'https://user:password@host', 'added')
  ).rejects.toThrow()
  await expect(
    appendSkillActivity(library, 'alpha', 'updated', {
      ...actor,
      sessionId: 'https://host/?token=secret'
    })
  ).rejects.toThrow()
  await writeFile(join(library, '.activity.jsonl'), `${text}{broken}\n{"skill":"invalid"}\n`)
  expect(await readSkillActivity(library)).toHaveLength(1)
  await appendSkillActivity(library, 'alpha', 'added')
  expect((await readSkillActivity(library)).map((entry) => entry.action)).toEqual([
    'added',
    'updated'
  ])
  expect(await readFile(join(library, '.activity.jsonl'), 'utf8')).toContain(
    '{broken}\n{"skill":"invalid"}\n'
  )
})
it('refuses linked activity files and names I/O failures', async () => {
  const library = await setup()
  await mkdir(library, { recursive: true })
  const outside = join(root, 'outside')
  await writeFile(outside, 'private')
  await symlink(outside, join(library, '.activity.jsonl'))
  await expect(readSkillActivity(library)).rejects.toThrow('activity')
  await expect(appendSkillActivity(library, 'alpha', 'added')).rejects.toThrow('activity')
  expect(await readFile(outside, 'utf8')).toBe('private')
})
it('records real add, toggle, preset, edit and update writes with trusted attribution; omits refusals and no-ops', async () => {
  const library = await setup()
  const source = join(root, 'source')
  await mkdir(source)
  await writeFile(join(source, 'SKILL.md'), skillMarkdown('alpha', 'Test', 'private instructions'))
  const service = placementService(
    () => ({ spaces: [], projects: [] }) as unknown as AppState,
    async () => ({}),
    () => {}
  )
  vi.spyOn(paths, 'claudeBase').mockReturnValue(join(root, 'claude'))
  vi.spyOn(paths, 'agentsBase').mockReturnValue(join(root, 'agents'))
  const { api } = service
  await api.addSkills({ kind: 'folder', location: source }, ['alpha'], [])
  await api.placeSkill('alpha', 'base:claude', false)
  await api.placeSkill('alpha', 'base:claude', false)
  await api.removeSkill('alpha', 'base:claude')
  await api.removeSkill('alpha', 'base:claude')
  await api.saveSkillPreset({ id: 'p', name: 'Preset', skills: ['alpha'] })
  await api.applySkillPreset('p', ['base:claude'], true)
  await api.applySkillPreset('p', ['base:claude'], true)
  await api.applySkillPreset('p', ['base:claude'], false)
  await api.placeSkill('alpha', 'base:claude', false)
  await writeFile(
    join(paths.claudeBase(), 'skills/alpha/SKILL.md'),
    skillMarkdown('alpha', 'Test', 'Edited instructions')
  )
  await api.placeSkill('alpha', 'base:claude', false)
  await api.saveSkillEdits('alpha', 'base:claude')
  await writeFile(join(source, 'extra'), 'secret token')
  await api.checkSkillUpdates()
  await api.updateSkill('alpha')
  await api.setSkillUpdateMode('auto')
  await writeFile(join(source, 'extra'), 'another secret')
  await api.checkSkillUpdates()
  const entries = (await readSkillActivity(library)).reverse()
  expect(entries.map((entry) => entry.action)).toEqual([
    'added',
    'turned-on',
    'turned-off',
    'turned-on',
    'turned-off',
    'turned-on',
    'updated',
    'updated',
    'updated'
  ])
  expect(entries.slice(0, -1).every((entry) => entry.actor === 'user')).toBe(true)
  expect(entries.at(-1)?.actor).toBe('auto-update')
  expect(await readFile(join(library, '.activity.jsonl'), 'utf8')).not.toMatch(
    /instructions|secret|source/
  )
})

it('logs adoption, replacement and initial placements without source paths or contents', async () => {
  const library = await setup()
  vi.spyOn(paths, 'claudeBase').mockReturnValue(join(root, 'claude'))
  vi.spyOn(paths, 'agentsBase').mockReturnValue(join(root, 'agents'))
  const dir = join(paths.claudeBase(), 'skills')
  const source = join(dir, 'alpha')
  await mkdir(source, { recursive: true })
  await writeFile(join(source, 'SKILL.md'), skillMarkdown('alpha', 'Test', 'private instructions'))
  const { readForeignSkills } = await import('../../src/main/skills/foreign-skills')
  const foreign = (await readForeignSkills(dir, 'claude', {})).foreign[0]
  if (!foreign.key) throw new Error('Missing key')
  const { api } = placementService(
    () => ({ spaces: [], projects: [] }) as unknown as AppState,
    async () => ({}),
    () => {}
  )
  await api.adoptSkill('base:claude', foreign.key)
  expect((await readSkillActivity(library)).map((entry) => entry.action)).toEqual([
    'turned-on',
    'added'
  ])
  await expect(api.adoptSkill('base:claude', foreign.key)).rejects.toThrow()
  const codexDir = join(paths.agentsBase(), 'skills')
  await mkdir(join(codexDir, 'alpha'), { recursive: true })
  await writeFile(join(codexDir, 'alpha/SKILL.md'), skillMarkdown('alpha', 'Other', 'Other'))
  const other = (await readForeignSkills(codexDir, 'codex', {})).foreign[0]
  if (!other.key) throw new Error('Missing key')
  await api.replaceForeignSkill('base:codex', other.key)
  expect((await readSkillActivity(library))[0]).toMatchObject({
    skill: 'alpha',
    action: 'turned-on',
    actor: 'user'
  })
  expect(await readFile(join(library, '.activity.jsonl'), 'utf8')).not.toMatch(
    /instructions|source|\/skills/
  )
})

it('records successful imports with placements and no history for a rolled-back import', async () => {
  const library = await setup()
  const { addSkills } = await import('../../src/main/skills/import-skills')
  const source = join(root, 'source')
  await mkdir(source)
  await writeFile(join(source, 'SKILL.md'), skillMarkdown('alpha', 'Test', 'Instructions'))
  const target = join(root, 'target')
  await mkdir(join(target, 'alpha'), { recursive: true })
  await expect(
    addSkills(library, { kind: 'folder', location: source }, ['alpha'], [target], {})
  ).rejects.toThrow()
  expect(await readSkillActivity(library)).toEqual([])
  await addSkills(
    library,
    { kind: 'folder', location: source },
    ['alpha'],
    [join(root, 'other'), join(root, 'another')],
    {}
  )
  expect((await readSkillActivity(library)).map((entry) => entry.action)).toEqual([
    'turned-on',
    'turned-on',
    'added'
  ])
})

it('imports successfully when the activity file contains a damaged line', async () => {
  const library = await setup()
  const source = join(root, 'source')
  await mkdir(source)
  await writeFile(join(source, 'SKILL.md'), skillMarkdown('alpha', 'Test', 'Instructions'))
  await mkdir(library)
  await writeFile(join(library, '.activity.jsonl'), 'damaged\n')
  const { addSkills } = await import('../../src/main/skills/import-skills')
  await addSkills(library, { kind: 'folder', location: source }, ['alpha'], [], {})
  expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toContain('Instructions')
  expect((await readSkillActivity(library)).map((entry) => entry.action)).toEqual(['added'])
})

it('records removals and accepts long valid skill names', async () => {
  const library = await setup()
  const name = 'a'.repeat(220)
  await appendSkillActivity(library, name, 'removed')
  expect(await readSkillActivity(library, name)).toEqual([
    { time: expect.any(String), skill: name, action: 'removed', actor: 'user' }
  ])
})

it('records an add when redoing an interrupted unindexed import', async () => {
  const library = await setup()
  const source = join(root, 'source')
  await mkdir(source)
  await writeFile(join(source, 'SKILL.md'), skillMarkdown('alpha', 'Test', 'New'))
  await mkdir(join(library, 'alpha'), { recursive: true })
  await writeFile(join(library, 'alpha/SKILL.md'), 'Old')
  const { addSkills } = await import('../../src/main/skills/import-skills')
  await addSkills(library, { kind: 'folder', location: source }, ['alpha'], [], {})
  expect((await readSkillActivity(library)).map((entry) => entry.action)).toEqual(['added'])
  expect(await readFile(join(library, 'alpha/SKILL.md'), 'utf8')).toContain('New')
})

async function installedSkill(): Promise<{
  library: string
  source: string
  api: ReturnType<typeof placementService>['api']
}> {
  const library = await setup()
  const source = join(root, 'source')
  await mkdir(source)
  await writeFile(join(source, 'SKILL.md'), skillMarkdown('alpha', 'Test', 'Instructions'))
  vi.spyOn(paths, 'claudeBase').mockReturnValue(join(root, 'claude'))
  vi.spyOn(paths, 'agentsBase').mockReturnValue(join(root, 'agents'))
  const { api } = placementService(
    () => ({ spaces: [], projects: [] }) as unknown as AppState,
    async () => ({}),
    () => {}
  )
  await api.addSkills({ kind: 'folder', location: source }, ['alpha'], [])
  return { library, source, api }
}

it('logs changed outdated and edited copies as updates and skips current copies', async () => {
  const { library, api } = await installedSkill()
  await api.placeSkill('alpha', 'base:claude', false)
  await writeFile(join(library, 'alpha/extra'), 'new')
  const index = await libraryIndex.readLibraryIndex(library)
  const { hashSkillFolder } = await import('../../src/main/skills/content-hash')
  index.skills.alpha.hash = await hashSkillFolder(join(library, 'alpha'))
  await libraryIndex.writeLibraryIndex(library, index)
  await api.placeSkill('alpha', 'base:claude', false)
  await api.placeSkill('alpha', 'base:claude', false)
  await writeFile(join(paths.claudeBase(), 'skills/alpha/extra'), 'edited')
  await api.placeSkill('alpha', 'base:claude', true)
  expect((await readSkillActivity(library)).map((entry) => entry.action)).toEqual([
    'updated',
    'updated',
    'turned-on',
    'added'
  ])
})

it('records placement and preset metadata before reporting an activity failure', async () => {
  const { library, api } = await installedSkill()
  const record = vi
    .spyOn(activity, 'appendSkillActivity')
    .mockRejectedValueOnce(new Error('Recording failed'))
  await expect(api.placeSkill('alpha', 'base:claude', false)).rejects.toThrow('Recording failed')
  expect((await libraryIndex.readLibraryIndex(library)).skills.alpha.placements).toEqual([
    join(paths.claudeBase(), 'skills')
  ])
  await api.saveSkillPreset({ id: 'p', name: 'Preset', skills: ['alpha'] })
  record.mockRejectedValueOnce(new Error('Recording failed'))
  expect((await api.applySkillPreset('p', ['base:claude'], false)).failed).toHaveLength(1)
  expect((await libraryIndex.readLibraryIndex(library)).skills.alpha.placements).toEqual([])
})

it('does not log a placement or preset when its metadata follow-up fails', async () => {
  const { library, api } = await installedSkill()
  const record = vi
    .spyOn(libraryIndex, 'recordSkillPlacement')
    .mockRejectedValueOnce(new Error('Index failed'))
  await expect(api.placeSkill('alpha', 'base:claude', false)).rejects.toThrow('Index failed')
  await api.saveSkillPreset({ id: 'p', name: 'Preset', skills: ['alpha'] })
  record.mockRejectedValueOnce(new Error('Index failed'))
  expect((await api.applySkillPreset('p', ['base:claude'], false)).failed).toHaveLength(1)
  expect((await readSkillActivity(library)).map((entry) => entry.action)).toEqual(['added'])
})

it('refreshes edited copies and updates the snapshot before reporting activity failures', async () => {
  const { library, source, api } = await installedSkill()
  await api.placeSkill('alpha', 'base:claude', false)
  await api.placeSkill('alpha', 'base:codex', false)
  const claude = join(paths.claudeBase(), 'skills/alpha')
  const codex = join(paths.agentsBase(), 'skills/alpha')
  await writeFile(join(claude, 'extra'), 'edited')
  const record = vi
    .spyOn(activity, 'appendSkillActivity')
    .mockRejectedValueOnce(new Error('Recording failed'))
  await expect(api.saveSkillEdits('alpha', 'base:claude')).rejects.toThrow('Recording failed')
  expect(await readFile(join(codex, 'extra'), 'utf8')).toBe('edited')
  const { classifyPlacement } = await import('../../src/main/skills/placement-state')
  expect(await classifyPlacement(join(paths.claudeBase(), 'skills'), 'alpha')).toBe('current')
  await writeFile(join(source, 'extra'), 'updated')
  await api.checkSkillUpdates()
  record.mockRejectedValueOnce(new Error('Recording failed'))
  await expect(api.updateSkill('alpha')).rejects.toThrow('Recording failed')
  expect((await api.readSkillUpdates()).updates).toEqual([])
  expect((await api.readSkillUpdates()).results.alpha.updated).toBe(2)
  expect(await readFile(join(claude, 'extra'), 'utf8')).toBe('updated')
  expect(await readFile(join(codex, 'extra'), 'utf8')).toBe('updated')
  expect((await libraryIndex.readLibraryIndex(library)).skills.alpha.placements).toHaveLength(2)
})

it('finishes adoption metadata before reporting a turned-on recording failure', async () => {
  const library = await setup()
  const target = join(root, 'target')
  await mkdir(join(target, 'alpha'), { recursive: true })
  await writeFile(join(target, 'alpha/SKILL.md'), skillMarkdown('alpha', 'Test', 'Instructions'))
  const { readForeignSkills } = await import('../../src/main/skills/foreign-skills')
  const foreign = (await readForeignSkills(target, 'claude', {})).foreign[0]
  if (!foreign.key) throw new Error('Missing key')
  const append = activity.appendSkillActivity
  vi.spyOn(activity, 'appendSkillActivity')
    .mockImplementationOnce(append)
    .mockRejectedValueOnce(new Error('Recording failed'))
  const { adoptSkill } = await import('../../src/main/skills/adopt')
  await expect(
    adoptSkill(
      library,
      target,
      foreign.key,
      [],
      () => [],
      () => undefined,
      () => 'claude'
    )
  ).rejects.toThrow('Recording failed')
  expect((await libraryIndex.readLibraryIndex(library)).skills.alpha.placements).toEqual([target])
  const { classifyPlacement } = await import('../../src/main/skills/placement-state')
  expect(await classifyPlacement(target, 'alpha')).toBe('current')
})

it('clears removed skills from update state before reporting a journal failure', async () => {
  const { library, source, api } = await installedSkill()
  await writeFile(join(source, 'extra'), 'changed')
  await api.checkSkillUpdates()
  vi.spyOn(activity, 'appendSkillActivity').mockRejectedValueOnce(new Error('journal blocked'))
  await expect(api.removeLibrarySkills(['alpha'])).rejects.toThrow('journal blocked')
  expect((await libraryIndex.readLibraryIndex(library)).skills).toEqual({})
  expect((await api.readSkillUpdates()).updates).toEqual([])
})

it('reads an entry written before places were recorded', async () => {
  const library = await setup()
  await mkdir(library)
  const old = {
    time: '2026-11-14T00:00:00.000Z',
    skill: 'alpha',
    action: 'turned-on',
    actor: 'user'
  }
  await writeFile(join(library, '.activity.jsonl'), `${JSON.stringify(old)}\n`)
  expect(await readSkillActivity(library)).toEqual([old])
})

it('names the place and agent on every turned-on and turned-off row', async () => {
  const { library } = await installedSkill()
  const state = {
    spaces: [{ id: 'acme', name: 'Acme Corp' }],
    projects: [{ id: 'app', name: 'App', repoPath: join(root, 'repo') }]
  } as unknown as AppState
  const { api } = placementService(
    () => state,
    async () => ({}),
    () => {}
  )
  await api.placeSkill('alpha', 'base:claude', false)
  await api.removeSkill('alpha', 'base:claude')
  await api.saveSkillPreset({ id: 'p', name: 'Preset', skills: ['alpha'] })
  await api.applySkillPreset('p', ['base:claude', 'base:codex'], true)
  await api.applySkillPreset('p', ['project:app:codex'], true)
  const places = (await readSkillActivity(library))
    .reverse()
    .filter((entry) => entry.action !== 'added')
    .map((entry) => [entry.action, entry.place])
  expect(places).toEqual([
    ['turned-on', { label: 'All spaces', agent: 'claude' }],
    ['turned-off', { label: 'All spaces', agent: 'claude' }],
    ['turned-on', { label: 'All spaces', agent: 'claude' }],
    ['turned-on', { label: 'All spaces', agent: 'codex' }],
    ['turned-on', { label: 'App', agent: 'codex' }]
  ])
})

it('names the place and agent for imports with placements', async () => {
  const library = await setup()
  vi.spyOn(paths, 'claudeBase').mockReturnValue(join(root, 'claude'))
  vi.spyOn(paths, 'agentsBase').mockReturnValue(join(root, 'agents'))
  const source = join(root, 'source')
  await mkdir(source)
  await writeFile(join(source, 'SKILL.md'), skillMarkdown('alpha', 'Test', 'Instructions'))
  const { api } = placementService(
    () => ({ spaces: [], projects: [] }) as unknown as AppState,
    async () => ({}),
    () => {}
  )
  await api.addSkills(
    { kind: 'folder', location: source },
    ['alpha'],
    ['base:claude', 'base:codex']
  )
  expect(
    (await readSkillActivity(library))
      .filter((entry) => entry.action === 'turned-on')
      .map((e) => e.place)
  ).toEqual([
    { label: 'All spaces', agent: 'codex' },
    { label: 'All spaces', agent: 'claude' }
  ])
})

it('names the place and agent for adoption, replacement, agent requests and batch turn off', async () => {
  const { library, api } = await installedSkill()
  const { readForeignSkills } = await import('../../src/main/skills/foreign-skills')
  const claudeDir = join(paths.claudeBase(), 'skills')
  await mkdir(join(claudeDir, 'beta'), { recursive: true })
  await writeFile(join(claudeDir, 'beta/SKILL.md'), skillMarkdown('beta', 'Test', 'Instructions'))
  const foreign = (await readForeignSkills(claudeDir, 'claude', {})).foreign[0]
  if (!foreign.key) throw new Error('Missing key')
  await api.adoptSkill('base:claude', foreign.key)
  const codexDir = join(paths.agentsBase(), 'skills')
  await mkdir(join(codexDir, 'alpha'), { recursive: true })
  await writeFile(join(codexDir, 'alpha/SKILL.md'), skillMarkdown('alpha', 'Other', 'Other'))
  const other = (await readForeignSkills(codexDir, 'codex', {})).foreign[0]
  if (!other.key) throw new Error('Missing key')
  await api.replaceForeignSkill('base:codex', other.key)
  const { hashSkillFolder } = await import('../../src/main/skills/content-hash')
  const service = placementService(
    () => ({ spaces: [], projects: [] }) as unknown as AppState,
    async () => ({}),
    () => {}
  )
  await service.api.removeSkill('alpha', 'base:claude')
  await service.approve({
    name: 'alpha',
    targetId: 'base:claude',
    hash: await hashSkillFolder(join(library, 'alpha')),
    actor: 'user',
    validate: async () => {}
  })
  await service.api.saveSkillPreset({ id: 'p', name: 'Preset', skills: ['alpha'] })
  await service.api.applySkillPreset('p', ['base:claude', 'base:codex'], false)
  const rows = (await readSkillActivity(library))
    .reverse()
    .filter((entry) => entry.action === 'turned-on' || entry.action === 'turned-off')
    .map((entry) => [entry.skill, entry.action, entry.place])
  expect(rows).toEqual([
    ['beta', 'turned-on', { label: 'All spaces', agent: 'claude' }],
    ['alpha', 'turned-on', { label: 'All spaces', agent: 'codex' }],
    ['alpha', 'turned-on', { label: 'All spaces', agent: 'claude' }],
    ['alpha', 'turned-off', { label: 'All spaces', agent: 'claude' }],
    ['alpha', 'turned-off', { label: 'All spaces', agent: 'codex' }]
  ])
})

it('records a place for a project with a very long name', async () => {
  const library = await setup()
  const label = 'p'.repeat(255)
  await appendSkillActivity(library, 'alpha', 'turned-on', 'user', { label, agent: 'claude' })
  expect((await readSkillActivity(library))[0].place?.label).toBe(label)
})
