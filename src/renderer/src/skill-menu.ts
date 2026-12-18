import { scopeKey } from '../../shared/types'
import {
  placeSkills as countedOnPlace,
  sessionSkills,
  type PlaceWorld
} from './components/skills/places'
import type { AgentKind, SkillsScope, SkillUsage, TargetScope } from '../../shared/types'

export interface MenuSkill {
  name: string
  description: string
  pack?: string
  calls: number
}

export interface MenuPlace {
  agent: AgentKind
  projectId: string | null
  spaceId: string | null
}

const TRIGGERS: Partial<Record<AgentKind, string>> = { claude: '/', codex: '$' }

export const skillTrigger = (agent: AgentKind): string | null => TRIGGERS[agent] ?? null

// The menu belongs to the first word of a message: the trigger, then the filter typed so far.
export function menuQuery(text: string, agent: AgentKind): string | null {
  const trigger = skillTrigger(agent)
  if (!trigger || !text.startsWith(trigger) || /\s/.test(text)) return null
  return text.slice(trigger.length)
}

// The menu lists what the place page counts for the session's place: a project, else its space, else All spaces.
function placeScope(world: PlaceWorld, { projectId, spaceId }: MenuPlace): SkillsScope | undefined {
  const find = (scope: TargetScope): SkillsScope | undefined =>
    world.scopes.find((entry) => scopeKey(entry.scope) === scopeKey(scope))
  return (
    (projectId ? find({ kind: 'project', projectId }) : undefined) ??
    (spaceId ? find({ kind: 'space', spaceId }) : undefined) ??
    find({ kind: 'base' })
  )
}

export function placeSkills(
  world: PlaceWorld,
  usage: SkillUsage | null,
  place: MenuPlace
): MenuSkill[] {
  const scope = placeScope(world, place)
  if (!scope) return []
  const descriptions = sessionSkills(world, scope, place.agent)
  const on = countedOnPlace(world, scope, place.agent)
  const calls = new Map<string, number>()
  for (const use of usage?.skills ?? []) calls.set(use.name, (calls.get(use.name) ?? 0) + use.calls)
  const found = new Map<string, MenuSkill>()
  const add = (name: string, description: string, pack?: string): void => {
    const known = found.get(name)
    if (known && (known.pack || !pack)) return
    found.set(name, {
      name,
      description: description || descriptions.get(name) || '',
      pack,
      calls: calls.get(name) ?? 0
    })
  }
  for (const pack of world.packs) {
    const names = on.packs.get(pack.id)
    if (!names || (pack.kind === 'plugin' && place.agent !== 'claude')) continue
    const label = pack.kind === 'single' || pack.kind === 'family' ? undefined : pack.name
    for (const skill of pack.skills)
      if (names.has(skill.name)) add(skill.name, skill.description, label)
  }
  for (const name of on.extra.keys()) add(name, '')
  return [...found.values()].sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name))
}

export const nameMatches = (skill: MenuSkill, query: string): boolean =>
  skill.name.toLowerCase().includes(query.toLowerCase())

// Skills whose name holds the typed word come first.
export function filterSkills(skills: MenuSkill[], query: string): MenuSkill[] {
  const needle = query.toLowerCase()
  return [
    ...skills.filter((skill) => nameMatches(skill, query)),
    ...skills.filter(
      (skill) => !nameMatches(skill, query) && skill.description.toLowerCase().includes(needle)
    )
  ]
}

export const skillOptionId = (menuId: string, name: string): string => `${menuId}-${name}`

export const insertSkill = (name: string, agent: AgentKind): string =>
  `${skillTrigger(agent) ?? ''}${name} `

export function moveActive(index: number, key: 'ArrowDown' | 'ArrowUp', count: number): number {
  return (index + (key === 'ArrowDown' ? 1 : count - 1)) % count
}
