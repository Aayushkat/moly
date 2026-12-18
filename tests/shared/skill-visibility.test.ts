import { expect, it } from 'vitest'
import {
  agentsThatSee,
  visibleSkillTargets,
  type SkillVisibilityScopes
} from '../../src/shared/skill-visibility'
import type {
  AgentKind,
  PlacementState,
  SkillPack,
  SkillsScope,
  Space
} from '../../src/shared/types'
import { target } from '../fixtures/skills'

const space: Pick<Space, 'id' | 'configMode' | 'plugins'> = {
  id: 's',
  configMode: 'shared',
  plugins: { enabled: [], disabled: [] }
}
const scope = (
  place: SkillsScope['scope'],
  vendor: AgentKind,
  state?: PlacementState
): SkillsScope => ({
  scope: place,
  label: '',
  targets: [target('target', vendor, '/skills', state ? { review: state } : {})]
})
const world = (scopes: SkillsScope[] = [], packs: SkillPack[] = []): SkillVisibilityScopes => ({
  scopes,
  packs,
  plugins: [],
  setPlugins: {}
})
const pack = (kind: SkillPack['kind']): SkillPack => ({
  id: kind,
  kind,
  name: 'tools',
  source: 'tools@market',
  size: 0,
  oldVersionsSize: 0,
  skills: [{ name: 'review', description: '', path: '/review', size: 0, estimatedTokens: 0 }]
})

it('inherits base folders only for shared settings and includes matching project folders', () => {
  const scopes = world([
    scope({ kind: 'base' }, 'claude', 'current'),
    scope({ kind: 'project', projectId: 'p' }, 'codex', 'current'),
    scope({ kind: 'space', spaceId: 'other' }, 'grok', 'current'),
    scope({ kind: 'project', projectId: 'other' }, 'claude', 'current')
  ])
  expect(agentsThatSee(scopes, space, 'p', 'review')).toEqual(['claude', 'codex'])
  expect(agentsThatSee(scopes, { ...space, configMode: 'own' }, 'p', 'review')).toEqual(['codex'])
  expect(agentsThatSee(scopes, { ...space, configMode: 'own' }, 'other-p', 'review')).toEqual([])
})

it.each(['shared', 'own'] as const)(
  'sees a Claude-only skill in its own %s space folder',
  (configMode) => {
    const scopes = world([scope({ kind: 'space', spaceId: 's' }, 'claude', 'current')])
    expect(agentsThatSee(scopes, { ...space, configMode }, 'p', 'review')).toEqual(['claude'])
  }
)

it.each(['current', 'outdated', 'edited', 'foreign'] as const)('counts a %s placement', (state) => {
  expect(
    agentsThatSee(world([scope({ kind: 'base' }, 'codex', state)]), space, 'p', 'review')
  ).toEqual(['codex'])
})

it('ignores absent, unknown and legacy placements', () => {
  const scopes = world([scope({ kind: 'base' }, 'codex', 'absent')])
  scopes.scopes[0].targets[0].legacy = [{ name: 'review', description: '', path: '/legacy' }]
  expect(agentsThatSee(scopes, space, 'p', 'review')).toEqual([])
  expect(agentsThatSee(scopes, space, 'p', 'unknown')).toEqual([])
  expect(agentsThatSee(scopes, space, 'p', 'toString')).toEqual([])
})

it.each(['foreign', 'synced', 'suites'] as const)('counts skills from %s', (kind) => {
  const scopes = world([scope({ kind: 'base' }, 'codex')], [pack('suite')])
  const folder = scopes.scopes[0].targets[0]
  if (kind === 'suites') folder.suites = [{ name: 'tools', path: '/tools', count: 1 }]
  else if (kind === 'synced')
    folder.synced = [{ name: 'review', description: '', path: '/review', copies: 1 }]
  else folder.foreign = [{ name: 'review', description: '', path: '/review' }]
  expect(agentsThatSee(scopes, space, 'p', 'review')).toEqual(['codex'])
  expect(agentsThatSee(scopes, space, 'p', 'unknown')).toEqual([])
})

it.each(['shared', 'own'] as const)(
  'Grok sees only its space folder with %s settings',
  (configMode) => {
    const scopes = world([
      scope({ kind: 'base' }, 'grok', 'current'),
      scope({ kind: 'project', projectId: 'p' }, 'grok', 'current'),
      scope({ kind: 'space', spaceId: 'other' }, 'grok', 'current')
    ])
    expect(agentsThatSee(scopes, { ...space, configMode }, 'p', 'review')).toEqual([])
    scopes.scopes = [...scopes.scopes, scope({ kind: 'space', spaceId: 's' }, 'grok', 'current')]
    expect(agentsThatSee(scopes, { ...space, configMode }, 'p', 'review')).toEqual(['grok'])
  }
)

it('uses plugin defaults for the selected settings and applies space overrides for Claude only', () => {
  const scopes = world([], [pack('plugin')])
  scopes.plugins = [{ id: 'tools@market', enabledInBase: true }]
  scopes.setPlugins = { s: [{ id: 'tools@market', enabledInBase: false }] }
  expect(agentsThatSee(scopes, space, 'p', 'review')).toEqual(['claude'])
  expect(agentsThatSee(scopes, { ...space, configMode: 'own' }, 'p', 'review')).toEqual([])
  expect(
    agentsThatSee(
      scopes,
      { ...space, plugins: { enabled: [], disabled: ['tools@market'] } },
      'p',
      'review'
    )
  ).toEqual([])
  expect(
    agentsThatSee(
      scopes,
      {
        ...space,
        configMode: 'own',
        plugins: { enabled: ['tools@market'], disabled: ['tools@market'] }
      },
      'p',
      'review'
    )
  ).toEqual(['claude'])
  scopes.plugins = []
  scopes.setPlugins = { s: [{ id: 'tools@market', enabledInBase: true }] }
  expect(agentsThatSee(scopes, space, 'p', 'review')).toEqual([])
  expect(agentsThatSee(scopes, { ...space, configMode: 'own' }, 'p', 'review')).toEqual(['claude'])
})

it('keeps folder visibility independent of plugin visibility and deduplicates agents', () => {
  const scopes = world(
    [
      scope({ kind: 'base' }, 'codex', 'current'),
      scope({ kind: 'space', spaceId: 's' }, 'claude', 'current'),
      scope({ kind: 'project', projectId: 'p' }, 'claude', 'current')
    ],
    [pack('plugin')]
  )
  expect(agentsThatSee(scopes, space, 'p', 'review')).toEqual(['claude', 'codex'])
})

it('returns original targets when filtering folder visibility', () => {
  const targets = [
    { scope: { kind: 'base' } as const, vendor: 'claude' as const, skillsDir: '/base' },
    { scope: { kind: 'space', spaceId: 's' } as const, vendor: 'grok' as const, skillsDir: '/grok' }
  ]
  expect(visibleSkillTargets(targets, space, 'p')).toEqual(targets)
  expect(visibleSkillTargets(targets, { ...space, configMode: 'own' }, 'p')).toEqual([targets[1]])
})
