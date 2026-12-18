import {
  AGENT_KINDS,
  type AgentKind,
  type KeptPack,
  type PackSkill,
  type SkillPack,
  type SkillsScope,
  type SkillUsage
} from '../../../../shared/types'
import {
  historyPack,
  packTick,
  skillCalls,
  uncountedNames,
  type Fixed,
  type PlaceChange,
  type PlaceRow,
  type PlaceSkills,
  type PlaceWorld
} from './places'

const MIN_HISTORY_DAYS = 7
const NEW_DAYS = 30
const KEPT_DAYS = 30
const DAY = 86_400_000

export type TidyLane = 'keep' | 'trim' | 'off'

// One pack on in the place being tidied, with the decision Moly suggests for it.
export interface TidyCard {
  pack: SkillPack
  lane: TidyLane
  mark: 'new' | 'unknown' | null
  // The agents whose runs are not counted that have the pack on; set when mark is 'unknown'.
  uncounted: AgentKind[]
  used: { name: string; calls: number }[]
  tokens: number
  trimmed: string[]
  saved: number
}

export interface SameNameCopy {
  pack: SkillPack
  skill: PackSkill
}

export interface SameName {
  name: string
  copies: SameNameCopy[]
  calls: number
}

export type TidySuggestion =
  | { kind: 'off'; pack: SkillPack; saved: number }
  | { kind: 'trim'; pack: SkillPack; used: number; saved: number }
  | { kind: 'clash'; name: string; packs: SkillPack[] }

// Why a tidy decision cannot be applied in the place: as for a tick, or two copies Moly only
// switches by their one shared name.
export type Blocked = Fixed | 'sameName'
type TidyChange = PlaceChange | { blocked: Blocked }

// Days from the first day with a skill call to today, within the 30-day window.
export function historyDays(usage: SkillUsage): number {
  const first = usage.days.findIndex((day) => day.calls > 0)
  return first === -1 ? 0 : usage.days.length - first
}

export const enoughHistory = (usage: SkillUsage | null): usage is SkillUsage =>
  usage !== null && historyDays(usage) >= MIN_HISTORY_DAYS

export const isNew = (installedAt: number | undefined, now: Date): boolean =>
  installedAt !== undefined && now.getTime() - installedAt < NEW_DAYS * DAY

// Runs are counted from Claude history only, so a pack on for another agent has unknown use; a
// plugin is Claude's alone. The rule lapses by itself once uncountedNames counts that agent.
export const uncountedAgents = (
  pack: SkillPack,
  uncounted: ReadonlyMap<string, ReadonlySet<AgentKind>>
): AgentKind[] =>
  pack.kind === 'plugin'
    ? []
    : AGENT_KINDS.filter((agent) =>
        pack.skills.some((skill) => uncounted.get(skill.name)?.has(agent))
      )

const tokensOf = (skills: readonly PackSkill[]): number =>
  skills.reduce((sum, skill) => sum + skill.estimatedTokens, 0)

function tidyCard(
  pack: SkillPack,
  names: ReadonlySet<string>,
  usage: SkillUsage | null,
  uncounted: AgentKind[],
  now: Date
): TidyCard {
  const calls = pack.skills.map((skill) => ({
    skill,
    calls: skillCalls(pack, skill.name, usage)
  }))
  const used = calls
    .filter(({ calls }) => calls > 0)
    .sort((a, b) => b.calls - a.calls)
    .map(({ skill, calls }) => ({ name: skill.name, calls }))
  const on = pack.skills.filter((skill) => names.has(skill.name))
  const fresh = (skill: PackSkill): boolean => isNew(skill.installedAt ?? pack.installedAt, now)
  const trimmed = calls
    .filter(({ skill, calls }) => calls === 0 && names.has(skill.name) && !fresh(skill))
    .map(({ skill }) => skill)
  const hasNew = on.some(fresh)
  const mark = uncounted.length > 0 ? 'unknown' : isNew(pack.installedAt, now) ? 'new' : null
  const lane: TidyLane =
    mark !== null
      ? 'keep'
      : used.length === 0 && !hasNew
        ? 'off'
        : used.length * 2 < pack.skills.length && trimmed.length > 0
          ? 'trim'
          : 'keep'
  const tokens = tokensOf(on)
  return {
    pack,
    lane,
    mark,
    uncounted,
    used,
    tokens,
    trimmed: trimmed.map(({ name }) => name),
    saved: lane === 'off' ? tokens : lane === 'trim' ? tokensOf(trimmed) : 0
  }
}

// The most tokens saved first.
export const bySaved = (a: TidyCard, b: TidyCard): number =>
  b.saved - a.saved || b.tokens - a.tokens

// Keep cards need nothing, so only Trim and Turn off cards count toward the progress. With none
// to decide, the bar shows full.
export function tidyProgress(
  cards: readonly TidyCard[],
  isDecided: (card: TidyCard) => boolean
): { decided: number; count: number; share: number } {
  const open = cards.filter(({ lane }) => lane !== 'keep')
  const decided = open.filter(isDecided).length
  return { decided, count: open.length, share: open.length === 0 ? 1 : decided / open.length }
}

// Splits one place's cards into those on the board and those kept. A kept pack stays off the board
// for 30 days, and only while it has no skill name it lacked when kept: a renamed skill counts as
// gained, a removed one does not. A record for a pack no longer on in the place has no card.
export function splitKept(
  cards: readonly TidyCard[],
  kept: Readonly<Record<string, KeptPack>>,
  now: Date
): { board: TidyCard[]; kept: TidyCard[] } {
  const isKept = ({ pack }: TidyCard): boolean => {
    const record = kept[pack.id]
    return (
      record !== undefined &&
      now.getTime() - record.keptAt < KEPT_DAYS * DAY &&
      pack.skills.every(({ name }) => record.skills.includes(name))
    )
  }
  return { board: cards.filter((card) => !isKept(card)), kept: cards.filter(isKept) }
}

// Packs on in the place, the most tokens saved first.
export function tidyCards(
  world: PlaceWorld,
  on: PlaceSkills,
  usage: SkillUsage | null,
  now: Date
): TidyCard[] {
  const uncounted = uncountedNames(world)
  return world.packs
    .flatMap((pack) => {
      const names = on.packs.get(pack.id)
      return names ? [tidyCard(pack, names, usage, uncountedAgents(pack, uncounted), now)] : []
    })
    .sort(bySaved)
}

// Names on in the place that more than one pack ships. History tells a plugin's copy apart, but
// not two copies called by the bare name, so those calls count once.
export function sameNames(
  world: PlaceWorld,
  on: PlaceSkills,
  usage: SkillUsage | null
): SameName[] {
  const holders = new Map<string, SameNameCopy[]>()
  for (const pack of world.packs) {
    for (const skill of pack.skills) {
      if (on.packs.get(pack.id)?.has(skill.name))
        holders.set(skill.name, [...(holders.get(skill.name) ?? []), { pack, skill }])
    }
  }
  return [...holders]
    .filter(([, copies]) => copies.length > 1)
    .map(([name, copies]) => {
      const hints = new Map(copies.map(({ pack }) => [historyPack(pack), pack]))
      const calls = [...hints.values()].reduce(
        (sum, pack) => sum + skillCalls(pack, name, usage),
        0
      )
      return { name, copies, calls }
    })
}

export function tidySuggestions(
  world: PlaceWorld,
  on: PlaceSkills,
  usage: SkillUsage | null,
  now: Date
): TidySuggestion[] {
  if (!enoughHistory(usage)) return []
  const packs = tidyCards(world, on, usage, now).flatMap((card): TidySuggestion[] =>
    card.lane === 'off'
      ? [{ kind: 'off', pack: card.pack, saved: card.saved }]
      : card.lane === 'trim'
        ? [{ kind: 'trim', pack: card.pack, used: card.used.length, saved: card.saved }]
        : []
  )
  const clashes = sameNames(world, on, usage).map(({ name, copies }): TidySuggestion => ({
    kind: 'clash',
    name,
    packs: copies.map(({ pack }) => pack)
  }))
  return [...packs, ...clashes]
}

type FixedIn = (pack: SkillPack, name: string) => Fixed | null

export function offChange(row: PlaceRow, card: TidyCard, fixed: FixedIn): TidyChange {
  const change = packTick(row, card.pack, fixed)
  return 'fixed' in change ? { blocked: change.fixed } : { ...change, on: false }
}

// A plugin's skills come and go with the plugin, so only other packs can be trimmed.
export function trimChange(card: TidyCard, fixed: FixedIn): TidyChange {
  if (card.pack.kind === 'plugin') return { blocked: 'plugin' }
  const reasons = card.trimmed.map((name) => fixed(card.pack, name))
  const names = card.trimmed.filter((_, index) => reasons[index] === null)
  if (names.length > 0) return { names, plugin: null, on: false }
  return { blocked: reasons.includes('space') ? 'space' : 'unmanaged' }
}

// Moly turns a skill off in a place by its name, which would take every copy outside a plugin
// with it, so only a plugin's copy can be the one kept.
export function keepCopyChange(same: SameName, keep: SameNameCopy, fixed: FixedIn): TidyChange {
  const others = same.copies.filter((copy) => copy.pack.id !== keep.pack.id)
  if (others.some((copy) => copy.pack.kind === 'plugin')) return { blocked: 'plugin' }
  if (keep.pack.kind !== 'plugin') return { blocked: 'sameName' }
  const reason = others.map((copy) => fixed(copy.pack, same.name)).find((why) => why !== null)
  return reason ? { blocked: reason } : { names: [same.name], plugin: null, on: false }
}

export interface PlacedChange {
  place: SkillsScope
  change: PlaceChange
}

// A plugin is switched per space, so in All spaces it is turned off in each space that has it on,
// through that space's own switch; elsewhere this does not apply and gives null.
export function offEverywhere(
  row: PlaceRow,
  rows: readonly PlaceRow[],
  pack: SkillPack
): PlacedChange[] | null {
  if (row.scope.scope.kind !== 'base' || pack.kind !== 'plugin') return null
  return rows
    .filter(({ scope, on }) => scope.scope.kind === 'space' && on.packs.has(pack.id))
    .map(({ scope }) => ({ place: scope, change: { names: [], plugin: pack.source, on: false } }))
}

export const undoChange = (change: PlaceChange): PlaceChange => ({ ...change, on: !change.on })
