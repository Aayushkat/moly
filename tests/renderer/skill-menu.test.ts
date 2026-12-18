import { expect, it } from 'vitest'
import type { PlaceWorld } from '../../src/renderer/src/components/skills/places'
import {
  filterSkills,
  insertSkill,
  menuQuery,
  moveActive,
  placeSkills,
  type MenuPlace,
  type MenuSkill
} from '../../src/renderer/src/skill-menu'
import type {
  AgentKind,
  PlacementState,
  SkillsScope,
  SkillsSnapshot,
  SkillUsage,
  TargetScope
} from '../../src/shared/types'

function scope(
  target: TargetScope,
  vendors: Partial<Record<AgentKind, Record<string, PlacementState>>>
): SkillsScope {
  return {
    scope: target,
    label: target.kind,
    targets: Object.entries(vendors).map(([vendor, states]) => ({
      id: `${target.kind}:${vendor}`,
      vendor: vendor as AgentKind,
      skillsDir: '/skills',
      states,
      links: {},
      foreign: [],
      suites: [],
      synced: [],
      legacy: []
    }))
  }
}

const library = (
  name: string,
  description = `About ${name}`
): SkillsSnapshot['skills'][number] => ({
  name,
  description,
  tags: [],
  source: { kind: 'folder', path: `/${name}` },
  addedAt: '2026-11-14T00:00:00.000Z'
})

const snapshot = (scopes: SkillsScope[], skills = ['b', 'a', 'c', 'd']): SkillsSnapshot => ({
  presets: [],
  skillFlows: [],
  skills: skills.map((name) => library(name)),
  scopes,
  packs: [
    {
      id: 'pack',
      kind: 'plugin',
      name: 'Review pack',
      source: 'review@market',
      skills: [{ name: 'a', description: '', path: '', size: 0, estimatedTokens: 0 }],
      size: 0,
      oldVersionsSize: 0
    }
  ],
  packErrors: []
})

const worldOf = (data: SkillsSnapshot, extra: Partial<PlaceWorld> = {}): PlaceWorld => ({
  scopes: data.scopes,
  packs: data.packs,
  skills: data.skills,
  spaces: [{ id: 's', configMode: 'own', plugins: { enabled: [], disabled: [] } }],
  projects: [{ id: 'p', spaceId: 's' }],
  plugins: [],
  setPlugins: {},
  ...extra
})

const used = (...calls: [string, number][]): SkillUsage => ({
  skills: calls.map(([name, count]) => ({ name, calls: count, lastCall: '2026-11-15T00:00:00Z' })),
  days: [],
  projects: []
})

const place: MenuPlace = { agent: 'claude', projectId: 'p', spaceId: 's' }

it('opens only for a first word that starts with the agent trigger', () => {
  expect(menuQuery('/', 'claude')).toBe('')
  expect(menuQuery('/rev', 'claude')).toBe('rev')
  expect(menuQuery('$rev', 'codex')).toBe('rev')
  expect(menuQuery('$rev', 'claude')).toBeNull()
  expect(menuQuery('/rev', 'codex')).toBeNull()
  expect(menuQuery('/rev ', 'claude')).toBeNull()
  expect(menuQuery('look at /rev', 'claude')).toBeNull()
  expect(menuQuery('/rev', 'grok')).toBeNull()
})

it('lists the skills turned on for the session agent in its project and space', () => {
  const data = snapshot([
    scope({ kind: 'project', projectId: 'p' }, { claude: { a: 'current', b: 'absent' } }),
    scope({ kind: 'space', spaceId: 's' }, { claude: { c: 'outdated', d: 'foreign' } }),
    scope({ kind: 'base' }, { claude: { e: 'current' } })
  ])
  const names = (world: PlaceWorld, at = place): string[] =>
    placeSkills(world, null, at)
      .map(({ name }) => name)
      .sort()
  expect(names(worldOf(data))).toEqual(['a', 'c', 'd'])
  expect(names(worldOf(data), { ...place, agent: 'codex' })).toEqual([])
  expect(placeSkills(worldOf(data), null, place).find(({ name }) => name === 'a')).toMatchObject({
    description: 'About a'
  })
})

it('lists managed, not managed, synced and plugin skills with their pack, as the place page counts them', () => {
  const data = snapshot([scope({ kind: 'space', spaceId: 's' }, { claude: { b: 'current' } })])
  const [target] = data.scopes[0].targets
  target.foreign = [{ name: 'loose', description: 'Found here' } as (typeof target.foreign)[number]]
  target.synced = [{ name: 'shared', description: 'Synced' } as (typeof target.synced)[number]]
  const world = worldOf(data, {
    plugins: [{ id: 'review@market', enabledInBase: false }],
    spaces: [{ id: 's', configMode: 'own', plugins: { enabled: ['review@market'], disabled: [] } }]
  })
  data.packs[0].skills[0].description = 'Reviews code'
  const skills = placeSkills(world, null, place)
  expect(skills.map(({ name, description, pack }) => [name, description, pack]).sort()).toEqual([
    ['a', 'Reviews code', 'Review pack'],
    ['b', 'About b', undefined],
    ['loose', 'Found here', undefined],
    ['shared', 'Synced', undefined]
  ])
})

it('reads the base config for a space that has none of its own for the agent', () => {
  const data = snapshot([
    scope({ kind: 'space', spaceId: 's' }, { grok: { a: 'current' } }),
    scope({ kind: 'base' }, { claude: { b: 'edited' } })
  ])
  expect(placeSkills(worldOf(data), null, place).map(({ name }) => name)).toEqual(['b'])
})

it('puts the skills used most in the last 30 days first, then the rest by name', () => {
  const data = snapshot([
    scope({ kind: 'project', projectId: 'p' }, { claude: { a: 'current', b: 'current' } }),
    scope({ kind: 'space', spaceId: 's' }, { claude: { c: 'current', d: 'current' } })
  ])
  const names = placeSkills(worldOf(data), used(['d', 5], ['c', 2], ['gone', 9]), place).map(
    ({ name }) => name
  )
  expect(names).toEqual(['d', 'c', 'a', 'b'])
})

it('adds up the calls of skills that share a name and names the pack, never a loose-skills group', () => {
  const data = snapshot([
    scope({ kind: 'project', projectId: 'p' }, { claude: { a: 'current', b: 'current' } })
  ])
  const [first] = data.packs
  data.packs = [
    { ...first, id: 'single', kind: 'single', name: 'Single skills' },
    { ...first, id: 'plugin', name: 'Review pack' }
  ]
  const at = '2026-11-15T00:00:00Z'
  const usage: SkillUsage = {
    skills: [
      { name: 'a', pack: 'x', calls: 2, lastCall: at },
      { name: 'a', pack: 'y', calls: 2, lastCall: at },
      { name: 'b', calls: 3, lastCall: at }
    ],
    days: [],
    projects: []
  }
  const skills = placeSkills(
    worldOf(data, { plugins: [{ id: 'review@market', enabledInBase: true }], spaces: [] }),
    usage,
    place
  )
  expect(skills.map(({ name, calls, pack }) => [name, calls, pack])).toEqual([
    ['a', 4, 'Review pack'],
    ['b', 3, undefined]
  ])
})

it('filters by name and description, listing name matches first', () => {
  const skills: MenuSkill[] = [
    { name: 'review', description: 'Check a diff', calls: 3 },
    { name: 'deploy', description: 'Ship it, then review logs', calls: 1 },
    { name: 'plan', description: 'Write a plan', calls: 0 }
  ]
  const later: MenuSkill[] = [
    { name: 'deploy', description: 'Ship it, then review logs', calls: 5 },
    { name: 'review', description: 'Check a diff', calls: 1 }
  ]
  expect(filterSkills(later, 'rev').map(({ name }) => name)).toEqual(['review', 'deploy'])
  expect(filterSkills(skills, '').map(({ name }) => name)).toEqual(['review', 'deploy', 'plan'])
  expect(filterSkills(skills, 'REV').map(({ name }) => name)).toEqual(['review', 'deploy'])
  expect(filterSkills(skills, 'zzz')).toEqual([])
})

it('inserts the skill with the trigger of the agent and a trailing space', () => {
  expect(insertSkill('review', 'claude')).toBe('/review ')
  expect(insertSkill('review', 'codex')).toBe('$review ')
})

it('moves the highlight around the ends of the list', () => {
  expect(moveActive(0, 'ArrowUp', 3)).toBe(2)
  expect(moveActive(2, 'ArrowDown', 3)).toBe(0)
  expect(moveActive(0, 'ArrowDown', 3)).toBe(1)
})
