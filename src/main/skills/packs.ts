import { basename } from 'node:path'
import type { PackSkill, SkillPack, SkillPackKind } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { selectActiveInstall, type PluginInstall } from '../config/readers/plugins'

const FAMILY_MIN = 3

export interface RemainingSkill {
  skill: PackSkill
  skillsDir: string
}

// A skill found in a skills folder; `real` is null when its real path leaves the scanned folders.
export interface Candidate {
  path: string
  skillsDir: string
  real: string | null
}

const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name)

export const sum = (sizes: readonly number[]): number =>
  sizes.reduce((total, size) => total + size, 0)

export function makePack({
  id,
  kind,
  name,
  source,
  skills,
  size = sum(skills.map((skill) => skill.size)),
  oldVersionsSize = 0
}: {
  id: string
  kind: SkillPackKind
  name: string
  source: string
  skills: readonly PackSkill[]
  size?: number
  oldVersionsSize?: number
}): SkillPack {
  return { id, kind, name, source, skills: [...skills].sort(byName), size, oldVersionsSize }
}

export function oncePerName(skills: readonly PackSkill[]): PackSkill[] {
  const first = new Map<string, PackSkill>()
  for (const skill of [...skills].sort(byName)) {
    if (!first.has(skill.name)) first.set(skill.name, skill)
  }
  return [...first.values()]
}

const versionOf = (install: PluginInstall): string =>
  install.version ?? basename(install.installPath)

// A cached version another install still uses is not old, since removing it would break that
// install; it is counted in the pack's own size instead.
export function pluginVersions(
  installs: readonly PluginInstall[],
  cached: readonly string[]
): { active: string; inUse: string[]; old: string[] } | null {
  const install = selectActiveInstall([...installs], null) ?? installs[0]
  if (!install || !cached.includes(versionOf(install))) return null
  const active = versionOf(install)
  const used = new Set(installs.map(versionOf))
  return {
    active,
    inUse: cached.filter((version) => version !== active && used.has(version)),
    old: cached.filter((version) => !used.has(version))
  }
}

// The first candidate for a real folder wins, so listing real folders before links shows a skill
// reached both ways at its own folder. Folders a plugin, suite or synced pack already holds are
// skipped; a skill skills.sh installed joins its source's pack; anything else stays for the
// family and single packs.
export function assignSkills(
  candidates: readonly Candidate[],
  claimed: ReadonlySet<string>,
  sources: ReadonlyMap<string, string>
): { bySource: Map<string, Candidate[]>; remaining: Candidate[] } {
  const seen = new Set(claimed)
  const bySource = new Map<string, Candidate[]>()
  const remaining: Candidate[] = []
  for (const candidate of candidates) {
    const { real } = candidate
    if (real === null) {
      remaining.push(candidate)
      continue
    }
    if (seen.has(real)) continue
    seen.add(real)
    const source = sources.get(real)
    if (source === undefined) remaining.push(candidate)
    else bySource.set(source, [...(bySource.get(source) ?? []), candidate])
  }
  return { bySource, remaining }
}

const prefixOf = (name: string): string | null =>
  name.includes('-') ? name.slice(0, name.indexOf('-')) : null

// Skills left after every other kind: the same name in two folders is one skill, sized by both copies.
export function familyAndSinglePacks(skills: readonly RemainingSkill[]): SkillPack[] {
  const merged = new Map<string, RemainingSkill>()
  for (const { skill, skillsDir } of [...skills].sort((a, b) => byName(a.skill, b.skill))) {
    const seen = merged.get(skill.name)
    if (seen) seen.skill.size += skill.size
    else merged.set(skill.name, { skill: { ...skill }, skillsDir })
  }
  const families = new Map<string, RemainingSkill[]>()
  for (const remaining of merged.values()) {
    const prefix = prefixOf(remaining.skill.name)
    if (prefix !== null) families.set(prefix, [...(families.get(prefix) ?? []), remaining])
  }
  const packs: SkillPack[] = []
  const grouped = new Set<string>()
  for (const [prefix, members] of families) {
    if (members.length < FAMILY_MIN) continue
    for (const member of members) grouped.add(member.skill.name)
    packs.push(
      makePack({
        id: `family:${prefix}`,
        kind: 'family',
        name: prefix,
        source: `${prefix}-*`,
        skills: members.map(({ skill }) => skill)
      })
    )
  }
  const singles = [...merged.values()].filter(({ skill }) => !grouped.has(skill.name))
  if (singles.length > 0)
    packs.push(
      makePack({
        id: 'single',
        kind: 'single',
        name: t('skills.singleSkills'),
        source: [...new Set(singles.map(({ skillsDir }) => skillsDir))].join(', '),
        skills: singles.map(({ skill }) => skill)
      })
    )
  return packs
}
