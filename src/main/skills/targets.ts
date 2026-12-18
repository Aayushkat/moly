import { join } from 'node:path'
import {
  scopeKey,
  type AppState,
  type SkillActivityPlace,
  type SkillTarget,
  type TargetScope
} from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { paths } from '../paths'
import { setRootsFor } from '../config/own-set'

export interface BaseRoots {
  claude: string
  agents: string
  codex: string
}

const pair = (scope: TargetScope, claude: string, codex: string): SkillTarget[] => [
  { scope, vendor: 'claude', skillsDir: join(claude, 'skills') },
  { scope, vendor: 'codex', skillsDir: join(codex, 'skills') }
]

export function targetsFor(
  state: AppState,
  base: BaseRoots,
  spaceHome: (spaceId: string) => string
): SkillTarget[] {
  return [
    { scope: { kind: 'base' }, vendor: 'claude', skillsDir: join(base.claude, 'skills') },
    // Codex reads user skills from ~/.agents/skills; ~/.codex/skills is its older folder.
    {
      scope: { kind: 'base' },
      vendor: 'codex',
      skillsDir: join(base.agents, 'skills'),
      legacyDir: join(base.codex, 'skills')
    },
    ...state.spaces.flatMap((space): SkillTarget[] => {
      const roots = setRootsFor(space)
      const scope: TargetScope = { kind: 'space', spaceId: space.id }
      return [
        ...(roots ? pair(scope, roots.claude, roots.codex) : []),
        { scope, vendor: 'grok', skillsDir: join(spaceHome(space.id), '.agents', 'skills') }
      ]
    }),
    ...state.projects.flatMap(({ id, repoPath }) =>
      pair({ kind: 'project', projectId: id }, join(repoPath, '.claude'), join(repoPath, '.agents'))
    )
  ]
}

export function skillTargets(state: AppState): SkillTarget[] {
  return targetsFor(
    state,
    { claude: paths.claudeBase(), agents: paths.agentsBase(), codex: paths.codexBase() },
    paths.strictHome
  )
}

export function skillTargetId(target: SkillTarget): string {
  const scope = target.scope
  if (scope.kind === 'base') return `base:${target.vendor}`
  return `${scope.kind}:${scope.kind === 'space' ? scope.spaceId : scope.projectId}:${target.vendor}`
}

export const targetsIn = (targets: readonly SkillTarget[], scope: TargetScope): SkillTarget[] =>
  targets.filter((target) => scopeKey(target.scope) === scopeKey(scope))

// A space that follows All spaces has only a Grok folder of its own; its Claude and Codex read All
// spaces' folders.
export function targetsReadIn(targets: readonly SkillTarget[], spaceId: string): SkillTarget[] {
  const own = targetsIn(targets, { kind: 'space', spaceId })
  if (!own.length || own.some((target) => target.vendor !== 'grok')) return own
  return [...targetsIn(targets, { kind: 'base' }), ...own]
}

export const siblingTargets = (target: SkillTarget, all: readonly SkillTarget[]): SkillTarget[] =>
  all.filter(
    (other) => other.vendor !== target.vendor && scopeKey(other.scope) === scopeKey(target.scope)
  )

export function skillTargetPlace(state: AppState, target: SkillTarget): SkillActivityPlace {
  const { scope } = target
  const label =
    scope.kind === 'base'
      ? t('config.baseLabel')
      : scope.kind === 'space'
        ? state.spaces.find((space) => space.id === scope.spaceId)?.name
        : state.projects.find((project) => project.id === scope.projectId)?.name
  return { label: label ?? skillTargetId(target), agent: target.vendor }
}
