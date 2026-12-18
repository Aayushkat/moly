import type {
  AgentKind,
  InstalledPlugin,
  LibrarySkill,
  PackSkill,
  Project,
  ScopeKey,
  SkillPack,
  SkillUsage,
  SkillsScope,
  SkillsTarget,
  Space
} from '../../../../shared/types'
import { estimateTokens } from '../../../../shared/skill-tokens'
import { MAX_ADOPT_BYTES } from '../../../../shared/numbers'
import { isSharedSpace, scopeKey } from './view-model'

export interface PlaceWorld {
  scopes: SkillsScope[]
  packs: SkillPack[]
  skills: LibrarySkill[]
  spaces: readonly Pick<Space, 'id' | 'configMode' | 'plugins'>[]
  projects: readonly Pick<Project, 'id' | 'spaceId'>[]
  plugins: readonly InstalledPlugin[]
  setPlugins: Readonly<Record<string, readonly InstalledPlugin[]>>
}

// What a new session in a place starts with: the names on per pack, and skills no pack holds with
// their estimated token cost.
export interface PlaceSkills {
  packs: Map<string, ReadonlySet<string>>
  extra: Map<string, number>
}

export interface PlaceRow {
  scope: SkillsScope
  key: ScopeKey
  nested: boolean
  follows: boolean
  own: boolean
  on: PlaceSkills
  count: number
  tokens: number
}

type PackCheck = 'on' | 'mixed' | 'off'

// Skill names in one agent folder of a place, with a description when one is known.
function targetSkills(target: SkillsTarget, world: PlaceWorld): Map<string, string> {
  const found = new Map<string, string>()
  const add = (name: string, description = ''): void => {
    if (!found.get(name)) found.set(name, description)
  }
  for (const [name, state] of Object.entries(target.states)) {
    if (state !== 'absent')
      add(name, world.skills.find((skill) => skill.name === name)?.description)
  }
  for (const skill of [...target.foreign, ...target.synced]) add(skill.name, skill.description)
  for (const suite of target.suites) {
    const pack = world.packs.find((pack) => pack.kind === 'suite' && pack.name === suite.name)
    for (const skill of pack?.skills ?? []) add(skill.name, skill.description)
  }
  return found
}

// Skill names in a place's own Claude and Codex folders, or only one agent's, with a description when one is known.
function folderSkills(
  scope: SkillsScope,
  world: PlaceWorld,
  agent?: AgentKind
): Map<string, string> {
  const found = new Map<string, string>()
  for (const target of scope.targets) {
    if (target.vendor === 'grok' || (agent && target.vendor !== agent)) continue
    for (const [name, description] of targetSkills(target, world)) {
      if (!found.get(name)) found.set(name, description)
    }
  }
  return found
}

// Moly counts runs from Claude history only, so a skill that is on in a Codex or Grok folder has
// unknown use; each such name maps to the agents it is on for.
export function uncountedNames(world: PlaceWorld): Map<string, Set<AgentKind>> {
  const names = new Map<string, Set<AgentKind>>()
  for (const { targets } of world.scopes) {
    for (const target of targets) {
      if (target.vendor === 'claude') continue
      for (const name of targetSkills(target, world).keys())
        names.set(name, (names.get(name) ?? new Set()).add(target.vendor))
    }
  }
  return names
}

export function spaceIdOf(world: PlaceWorld, scope: SkillsScope): string | null {
  const place = scope.scope
  if (place.kind === 'space') return place.spaceId
  if (place.kind === 'project')
    return world.projects.find((project) => project.id === place.projectId)?.spaceId ?? null
  return null
}

// The space a place belongs to; a space belongs to itself.
export function spaceOf(world: PlaceWorld, scope: SkillsScope): SkillsScope | undefined {
  const spaceId = spaceIdOf(world, scope)
  return world.scopes.find(
    (candidate) => candidate.scope.kind === 'space' && candidate.scope.spaceId === spaceId
  )
}

// A space without its own set reads All spaces; a project adds its own folders on top of its space.
export function sessionSkills(
  world: PlaceWorld,
  scope: SkillsScope,
  agent?: AgentKind
): Map<string, string> {
  const place = scope.scope
  if (place.kind === 'space' && isSharedSpace(scope)) {
    const base = world.scopes.find(({ scope: { kind } }) => kind === 'base')
    return base ? folderSkills(base, world, agent) : new Map()
  }
  const own = folderSkills(scope, world, agent)
  if (place.kind !== 'project') return own
  const space = spaceOf(world, scope)
  return space ? new Map([...own, ...sessionSkills(world, space, agent)]) : own
}

// The space's plugin choice wins over what its set (or ~/.claude/settings.json, for a space
// following All spaces) enables, as at launch.
function pluginOn(
  pack: SkillPack,
  space: PlaceWorld['spaces'][number] | undefined,
  world: PlaceWorld
): boolean {
  if (space?.plugins.enabled.includes(pack.source)) return true
  if (space?.plugins.disabled.includes(pack.source)) return false
  const enabled = space?.configMode === 'own' ? (world.setPlugins[space.id] ?? []) : world.plugins
  return enabled.some((plugin) => plugin.id === pack.source && plugin.enabledInBase)
}

export function placeSkills(world: PlaceWorld, scope: SkillsScope, agent?: AgentKind): PlaceSkills {
  const names = sessionSkills(world, scope, agent)
  const spaceId = spaceIdOf(world, scope)
  const space = world.spaces.find((candidate) => candidate.id === spaceId)
  const packs = new Map<string, ReadonlySet<string>>()
  const packed = new Set<string>()
  for (const pack of world.packs) {
    if (pack.kind === 'plugin') {
      if (pluginOn(pack, space, world))
        packs.set(pack.id, new Set(pack.skills.map((skill) => skill.name)))
      continue
    }
    const on = new Set(
      pack.skills.filter((skill) => names.has(skill.name)).map((skill) => skill.name)
    )
    for (const skill of pack.skills) packed.add(skill.name)
    if (on.size > 0) packs.set(pack.id, on)
  }
  const extra = new Map(
    [...names]
      .filter(([name]) => !packed.has(name))
      .map(([name, description]) => [name, estimateTokens(name, description)] as const)
  )
  return { packs, extra }
}

const sum = (values: Iterable<number>): number => [...values].reduce((all, value) => all + value, 0)

const onTokens = (pack: SkillPack, names: ReadonlySet<string>): number =>
  sum(pack.skills.filter((skill) => names.has(skill.name)).map((skill) => skill.estimatedTokens))

function totals(world: PlaceWorld, on: PlaceSkills): { count: number; tokens: number } {
  const packs = world.packs.flatMap((pack) => {
    const names = on.packs.get(pack.id)
    return names ? [{ pack, names }] : []
  })
  return {
    count: on.extra.size + sum(packs.map(({ names }) => names.size)),
    tokens: sum(on.extra.values()) + sum(packs.map(({ pack, names }) => onTokens(pack, names)))
  }
}

export function placeRows(world: PlaceWorld): PlaceRow[] {
  const row = (scope: SkillsScope, nested: boolean): PlaceRow => {
    const on = placeSkills(world, scope)
    return {
      scope,
      key: scopeKey(scope.scope),
      nested,
      follows: isSharedSpace(scope),
      own: scope.scope.kind === 'project' && folderSkills(scope, world).size > 0,
      on,
      ...totals(world, on)
    }
  }
  const projects = world.scopes.filter(({ scope }) => scope.kind === 'project')
  const projectsOf = (spaceId: string | null): SkillsScope[] =>
    projects.filter((scope) => spaceIdOf(world, scope) === spaceId)
  const spaces = world.scopes.filter(({ scope }) => scope.kind === 'space')
  const known = new Set(spaces.map((scope) => spaceIdOf(world, scope)))
  return [
    ...world.scopes.filter(({ scope }) => scope.kind === 'base').map((scope) => row(scope, false)),
    ...spaces.flatMap((space) => [
      row(space, false),
      ...projectsOf(spaceIdOf(world, space)).map((scope) => row(scope, true))
    ]),
    ...projects
      .filter((scope) => !known.has(spaceIdOf(world, scope)))
      .map((scope) => row(scope, false))
  ]
}

export function packCheck(pack: SkillPack, on: PlaceSkills): PackCheck {
  const count = on.packs.get(pack.id)?.size ?? 0
  return count === 0 ? 'off' : count >= pack.skills.length ? 'on' : 'mixed'
}

// History names a plugin's skill with the plugin's name in front; any other skill by its name alone.
export const historyPack = (pack: SkillPack): string | undefined =>
  pack.kind === 'plugin' ? pack.name : undefined

export function skillCalls(pack: SkillPack, name: string, usage: SkillUsage | null): number {
  const hint = historyPack(pack)
  return (usage?.skills ?? [])
    .filter((use) => use.name === name && use.pack === hint)
    .reduce((sum, use) => sum + use.calls, 0)
}

export const usedSkills = (pack: SkillPack, usage: SkillUsage | null): string[] =>
  pack.skills.filter((skill) => skillCalls(pack, skill.name, usage) > 0).map(({ name }) => name)

export const usedCount = (pack: SkillPack, usage: SkillUsage | null): number =>
  usedSkills(pack, usage).length

export const packCalls = (pack: SkillPack, usage: SkillUsage | null): number =>
  pack.skills.reduce((sum, skill) => sum + skillCalls(pack, skill.name, usage), 0)

export const packColor = (packs: readonly SkillPack[], pack: SkillPack): string =>
  `var(--space-${packs.indexOf(pack) % 10})`

export const packTokens = (pack: SkillPack): number =>
  pack.skills.reduce((sum, skill) => sum + skill.estimatedTokens, 0)

export function packHeat(pack: SkillPack, usage: SkillUsage | null): 0 | 1 | 2 | 3 {
  const share = pack.skills.length ? usedCount(pack, usage) / pack.skills.length : 0
  return share >= 0.5 ? 3 : share >= 0.2 ? 2 : share > 0 ? 1 : 0
}

export const skillHeat = (calls: number): 'hot' | 'warm' | 'cold' =>
  calls >= 100 ? 'hot' : calls > 0 ? 'warm' : 'cold'

// One part per pack a new session in the place starts with; skills outside every pack share a
// part with no pack.
interface BudgetPart {
  pack: SkillPack | null
  tokens: number
  idle: boolean
}

export function placeBudget(
  world: PlaceWorld,
  on: PlaceSkills,
  usage: SkillUsage | null
): BudgetPart[] {
  const parts = world.packs.flatMap((pack): BudgetPart[] => {
    const names = on.packs.get(pack.id)
    return names
      ? [{ pack, tokens: onTokens(pack, names), idle: usedCount(pack, usage) === 0 }]
      : []
  })
  const extra = sum(on.extra.values())
  if (extra > 0) parts.push({ pack: null, tokens: extra, idle: false })
  return parts.sort((a, b) => b.tokens - a.tokens)
}

// Why a skill cannot be switched in a place by itself: a plugin's skills come with the plugin, a
// project leaves what its space turns on, and Moly only places skills from its library.
export type Fixed = 'plugin' | 'space' | 'unmanaged'

export function fixedIn(
  world: PlaceWorld,
  scope: SkillsScope
): (pack: SkillPack, name: string) => Fixed | null {
  const space = scope.scope.kind === 'project' ? spaceOf(world, scope) : undefined
  const inherited = space ? sessionSkills(world, space) : new Map<string, string>()
  const managed = new Set(world.skills.filter((skill) => !skill.error).map((skill) => skill.name))
  return (pack, name) =>
    pack.kind === 'plugin'
      ? 'plugin'
      : inherited.has(name)
        ? 'space'
        : managed.has(name)
          ? null
          : 'unmanaged'
}

export interface PlaceChange {
  names: string[]
  plugin: string | null
  on: boolean
}

// Ticking a pack turns on what the place can switch when none of it is on, and turns it off
// otherwise; a plugin is switched through its space's plugin settings.
export function packTick(
  row: PlaceRow,
  pack: SkillPack,
  fixed: (pack: SkillPack, name: string) => Fixed | null
): PlaceChange | { fixed: Fixed } {
  const on = row.on.packs.get(pack.id)
  if (pack.kind === 'plugin')
    return row.scope.scope.kind === 'space'
      ? { names: [], plugin: pack.source, on: !on }
      : { fixed: 'plugin' }
  const reasons = pack.skills.map((skill) => fixed(pack, skill.name))
  const names = pack.skills.filter((_, index) => reasons[index] === null).map(({ name }) => name)
  if (names.length === 0) return { fixed: reasons.includes('space') ? 'space' : 'unmanaged' }
  return { names, plugin: null, on: !names.some((name) => on?.has(name)) }
}

// Skills added to a project are copied into its repository and committed, so nothing over the
// adoption limit is added there, whether a whole pack or a single skill.
export const tooBigForRepository = (row: PlaceRow, size: number, on: boolean): boolean =>
  row.scope.scope.kind === 'project' && on && size > MAX_ADOPT_BYTES

type Layer = 'space' | 'added' | 'written'

interface LayerPart {
  pack: SkillPack | null
  layer: Layer
  tokens: number
}

// What a project's sessions get from its space and what the project adds: library skills turned on
// here, and skills written in its repository that Moly did not place.
export interface ProjectLayers {
  space: SkillsScope
  fromSpace: number
  added: number
  parts: LayerPart[]
  packs: Map<string, { full: boolean; added: number }>
}

export function projectLayers(world: PlaceWorld, row: PlaceRow): ProjectLayers | null {
  const space = row.scope.scope.kind === 'project' ? spaceOf(world, row.scope) : undefined
  if (!space) return null
  const inSpace = placeSkills(world, space)
  const written = new Set(
    row.scope.targets.flatMap((target) => target.foreign.map((skill) => skill.name))
  )
  const split = new Map<string, Record<'space' | 'added', PackSkill[]>>()
  const packs = new Map<string, { full: boolean; added: number }>()
  for (const pack of world.packs) {
    const on = pack.skills.filter((skill) => row.on.packs.get(pack.id)?.has(skill.name))
    const shared = on.filter((skill) => inSpace.packs.get(pack.id)?.has(skill.name))
    const own = on.filter((skill) => !shared.includes(skill))
    split.set(pack.id, { space: shared, added: own })
    packs.set(pack.id, { full: packCheck(pack, inSpace) === 'on', added: own.length })
  }
  const parts: LayerPart[] = []
  let fromSpace = 0
  for (const { pack } of placeBudget(world, row.on, null)) {
    const layers = pack && split.get(pack.id)
    if (!pack || !layers) continue
    fromSpace += layers.space.length
    for (const layer of ['space', 'added'] as const) {
      const tokens = sum(layers[layer].map((skill) => skill.estimatedTokens))
      if (tokens > 0) parts.push({ pack, layer, tokens })
    }
  }
  const extra: Record<Layer, number> = { space: 0, added: 0, written: 0 }
  for (const [name, tokens] of row.on.extra) {
    const layer = inSpace.extra.has(name) ? 'space' : written.has(name) ? 'written' : 'added'
    extra[layer] += tokens
    if (layer === 'space') fromSpace++
  }
  for (const layer of ['space', 'added', 'written'] as const)
    if (extra[layer] > 0) parts.push({ pack: null, layer, tokens: extra[layer] })
  return { space, fromSpace, added: row.count - fromSpace, parts, packs }
}
