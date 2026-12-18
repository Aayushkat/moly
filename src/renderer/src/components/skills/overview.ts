import type { SkillPack, SkillUsage } from '../../../../shared/types'
import { enoughHistory, isNew, uncountedAgents } from './tidy'
import { historyPack, uncountedNames, usedCount, type PlaceRow, type PlaceWorld } from './places'

const DAY = 86_400_000
const TOP = 10
const FADING_AFTER_DAYS = 7

interface NameUse {
  name: string
  calls: number
  last: number
  pack: SkillPack | null
}

export interface OverviewModel {
  used: number
  total: number
  base: PlaceRow | undefined
  top: NameUse[]
  fading: Array<NameUse & { daysAgo: number }>
  never: SkillPack[]
  neverSkills: number
  learning: boolean
}

// One entry per skill name; a plugin skill and the same name called without it count together,
// shown in the pack with the most calls.
function byName(world: PlaceWorld, usage: SkillUsage | null): NameUse[] {
  const names = new Map<string, NameUse>()
  for (const use of [...(usage?.skills ?? [])].sort((a, b) => b.calls - a.calls)) {
    const last = Date.parse(use.lastCall)
    const known = names.get(use.name)
    if (known) {
      known.calls += use.calls
      known.last = Math.max(known.last, last)
    } else {
      const pack =
        world.packs.find(
          (pack) =>
            historyPack(pack) === use.pack && pack.skills.some((skill) => skill.name === use.name)
        ) ?? null
      names.set(use.name, { name: use.name, calls: use.calls, last, pack })
    }
  }
  return [...names.values()]
}

export function overviewModel(
  world: PlaceWorld,
  rows: readonly PlaceRow[],
  usage: SkillUsage | null,
  now: Date
): OverviewModel {
  const uses = byName(world, usage)
  const uncounted = uncountedNames(world)
  const never = world.packs.filter(
    (pack) =>
      usedCount(pack, usage) === 0 &&
      !isNew(pack.installedAt, now) &&
      uncountedAgents(pack, uncounted).length === 0
  )
  return {
    used: world.packs.reduce((all, pack) => all + usedCount(pack, usage), 0),
    total: world.packs.reduce((all, pack) => all + pack.skills.length, 0),
    base: rows.find(({ scope }) => scope.scope.kind === 'base'),
    top: [...uses].sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name)).slice(0, TOP),
    fading: uses
      .filter(({ last }) => now.getTime() - last > FADING_AFTER_DAYS * DAY)
      .sort((a, b) => a.last - b.last)
      .map((use) => ({ ...use, daysAgo: Math.floor((now.getTime() - use.last) / DAY) })),
    never,
    neverSkills: never.reduce((all, pack) => all + pack.skills.length, 0),
    learning: !enoughHistory(usage)
  }
}
