import { Archive, Folder, GitBranch, type LucideIcon } from 'lucide-react'
import type {
  AgentKind,
  SkillPreset,
  PresetResult,
  ForeignSkill,
  SkillSource,
  PlacementState,
  SkillsScope,
  SkillsSnapshot,
  SkillsTarget
} from '../../../../shared/types'
import { t } from '../../strings/t'
import { errorMessage } from '../../format'

export { scopeKey } from '../../../../shared/types'

export const managed = (
  state: PlacementState | undefined
): state is 'current' | 'edited' | 'outdated' =>
  state === 'current' || state === 'edited' || state === 'outdated'
export const managedNames = (targets: SkillsTarget[]): Set<string> =>
  new Set(
    targets.flatMap((target) =>
      Object.keys(target.states).filter((name) => managed(target.states[name]))
    )
  )
export const failure = (error: unknown, fallback: string): string =>
  error instanceof Error ? errorMessage(error) : fallback
export const placeable = (scope: SkillsScope): boolean =>
  scope.targets.some((target) => target.vendor !== 'grok')
export const isSharedSpace = (scope: SkillsScope): boolean =>
  scope.scope.kind === 'space' && !scope.targets.some((target) => target.vendor !== 'grok')

export function switchTargets(scope: SkillsScope): SkillsTarget[] {
  const agents = scope.targets.filter((target) => target.vendor !== 'grok')
  return agents.length ? agents : scope.targets
}

// Every agent counts, Grok included, so a skill on only for Grok in a mixed place still shows there.
export const skillPlaces = (scopes: readonly SkillsScope[], name: string): SkillsScope[] =>
  scopes.filter((scope) => scope.targets.some((target) => managed(target.states[name])))

export function onlyAgent(targets: SkillsTarget[], name: string): AgentKind | null {
  const on = targets.filter((target) => managed(target.states[name]))
  return targets.length > 1 && on.length === 1 ? on[0].vendor : null
}

// The targets one "On here" switch changes, in order; an edited or not-managed copy stands alone and opens its decision.
export function togglePlan(targets: SkillsTarget[], name: string): SkillsTarget[] {
  const state = (target: SkillsTarget): PlacementState => target.states[name] ?? 'absent'
  if (targets.some((target) => managed(state(target)))) {
    const edited = targets.find((target) => state(target) === 'edited' && !target.links[name])
    if (edited) return [edited]
    return targets
      .filter((target) => managed(state(target)))
      .sort((a, b) => Number(Boolean(b.links[name])) - Number(Boolean(a.links[name])))
  }
  const foreign = targets.find((target) => state(target) === 'foreign')
  return foreign ? [foreign] : targets.filter((target) => state(target) === 'absent')
}

export function sameSkillCount(scopes: SkillsScope[], skill: ForeignSkill): number {
  return skill.hash
    ? scopes
        .flatMap((scope) => scope.targets)
        .flatMap((target) => target.foreign)
        .filter(
          (copy) => copy.name === skill.name && copy.hash === skill.hash && copy.path !== skill.path
        ).length
    : 0
}

const placementActions = {
  absent: 'turnOn',
  edited: 'review',
  foreign: 'replaceForeign',
  current: 'turnOff',
  outdated: 'turnOff'
} as const
export const placementAction = (state: PlacementState): (typeof placementActions)[PlacementState] =>
  placementActions[state]

export function sourceDetails(source: SkillSource): {
  Icon: LucideIcon
  label: string
  full: string
} {
  if (source.kind === 'git')
    return {
      Icon: GitBranch,
      label: source.url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, ''),
      full: source.url
    }
  const full = source.kind === 'zip' ? source.file : source.path
  return { Icon: source.kind === 'zip' ? Archive : Folder, label: full, full }
}

export function presetTotal(preset: SkillPreset, skills: { name: string }[]): number {
  const names = new Set(skills.map((skill) => skill.name))
  return [...new Set(preset.skills)].filter((name) => names.has(name)).length
}

export function presetCount(preset: SkillPreset, scope: SkillsScope): number {
  return [...new Set(preset.skills)].filter((name) =>
    switchTargets(scope).some((target) => managed(target.states[name]))
  ).length
}
export function spaceTargetIds(snapshot: SkillsSnapshot): string[] {
  return snapshot.scopes.flatMap(({ scope, targets }) =>
    scope.kind === 'space' ? targets.map((target) => target.id) : []
  )
}

export function presetResult(result: PresetResult): string {
  return [
    t('presets.result', { changed: result.changed, skipped: result.skipped, kept: result.kept }),
    ...result.failed.map((f) => `${f.path}: ${f.message}`)
  ].join('\n')
}

export function matchesSkillTags(tags: string[], filters: (string | null)[]): boolean {
  return (
    !filters.length || filters.some((tag) => (tag === null ? !tags.length : tags.includes(tag)))
  )
}
