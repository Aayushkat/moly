import { expect, it } from 'vitest'
import {
  matchesSkillTags,
  onlyAgent,
  switchTargets,
  togglePlan
} from '../../src/renderer/src/components/skills/view-model'
import type { PlacementState, SkillsScope } from '../../src/shared/types'
import { target } from '../fixtures/skills'

const pair = (
  claude: PlacementState,
  codex: PlacementState,
  links: Record<string, 'claude' | 'codex'> = {}
): ReturnType<typeof target>[] => [
  target('claude', 'claude', '/c', { a: claude }),
  { ...target('codex', 'codex', '/x', { a: codex }), links }
]
const ids = (targets: ReturnType<typeof target>[]): string[] => targets.map((item) => item.id)

it('matches any selected tag, Untagged, and an empty filter', () => {
  expect(matchesSkillTags(['quality'], [])).toBe(true)
  expect(matchesSkillTags(['quality'], ['testing', 'quality'])).toBe(true)
  expect(matchesSkillTags(['quality'], ['testing'])).toBe(false)
  expect(matchesSkillTags([], [null])).toBe(true)
  expect(matchesSkillTags(['__untagged'], [null])).toBe(false)
  expect(matchesSkillTags(['__untagged'], ['__untagged'])).toBe(true)
})

it('switches Claude and Codex together and leaves Grok to its own switch, or to Grok alone', () => {
  const scope = (...targets: ReturnType<typeof target>[]): SkillsScope => ({
    scope: { kind: 'base' },
    label: 'Place',
    targets
  })
  const grok = target('grok', 'grok', '/g')
  expect(ids(switchTargets(scope(...pair('absent', 'absent'), grok)))).toEqual(['claude', 'codex'])
  expect(ids(switchTargets(scope(grok)))).toEqual(['grok'])
})

it('turns a skill on for every agent where it is absent, but a not-managed folder stands alone for the replace decision', () => {
  expect(ids(togglePlan(pair('absent', 'absent'), 'a'))).toEqual(['claude', 'codex'])
  expect(ids(togglePlan(pair('absent', 'foreign'), 'a'))).toEqual(['codex'])
  expect(ids(togglePlan(pair('foreign', 'absent'), 'a'))).toEqual(['claude'])
})

it('turns a skill off for every agent that has it, and reads as on with one agent', () => {
  expect(ids(togglePlan(pair('current', 'outdated'), 'a'))).toEqual(['claude', 'codex'])
  expect(ids(togglePlan(pair('current', 'absent'), 'a'))).toEqual(['claude'])
  expect(onlyAgent(pair('current', 'absent'), 'a')).toBe('claude')
  expect(onlyAgent(pair('absent', 'outdated'), 'a')).toBe('codex')
  expect(onlyAgent(pair('current', 'current'), 'a')).toBeNull()
  expect(onlyAgent(pair('absent', 'absent'), 'a')).toBeNull()
})

it('stops at an edited copy and changes nothing else, and removes a linked agent first', () => {
  expect(ids(togglePlan(pair('current', 'edited'), 'a'))).toEqual(['codex'])
  expect(ids(togglePlan(pair('edited', 'current', { a: 'claude' }), 'a'))).toEqual(['claude'])
  expect(ids(togglePlan(pair('current', 'current', { a: 'claude' }), 'a'))).toEqual([
    'codex',
    'claude'
  ])
})
