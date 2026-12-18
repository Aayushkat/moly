import {
  AGENT_KINDS,
  type AgentKind,
  type InstalledPlugin,
  type SkillPack,
  type SkillsScope,
  type SkillTarget,
  type Space
} from './types'

export function visibleSkillTargets<T extends Pick<SkillTarget, 'scope' | 'vendor'>>(
  targets: readonly T[],
  space: Pick<Space, 'id' | 'configMode'>,
  projectId: string
): T[] {
  return targets.filter(({ scope, vendor }) => {
    if (scope.kind === 'space') return scope.spaceId === space.id
    if (vendor === 'grok') return false
    return scope.kind === 'project' ? scope.projectId === projectId : space.configMode === 'shared'
  })
}

export interface SkillVisibilityScopes {
  scopes: readonly SkillsScope[]
  packs: readonly SkillPack[]
  plugins: readonly InstalledPlugin[]
  setPlugins: Readonly<Record<string, readonly InstalledPlugin[]>>
}

export function agentsThatSee(
  scopes: SkillVisibilityScopes,
  space: Pick<Space, 'id' | 'configMode' | 'plugins'>,
  projectId: string,
  skill: string
): AgentKind[] {
  const targets = visibleSkillTargets(
    scopes.scopes.flatMap(({ scope, targets }) => targets.map((target) => ({ ...target, scope }))),
    space,
    projectId
  )
  const agents = new Set<AgentKind>()
  for (const target of targets) {
    const state = target.states[skill]
    if (
      (Object.hasOwn(target.states, skill) && state !== 'absent') ||
      [...target.foreign, ...target.synced].some(({ name }) => name === skill) ||
      target.suites.some((suite) =>
        scopes.packs.some(
          (pack) =>
            pack.kind === 'suite' &&
            pack.name === suite.name &&
            pack.skills.some(({ name }) => name === skill)
        )
      )
    )
      agents.add(target.vendor)
  }
  for (const pack of scopes.packs) {
    if (pack.kind !== 'plugin' || !pack.skills.some(({ name }) => name === skill)) continue
    const installed =
      space.configMode === 'own' ? (scopes.setPlugins[space.id] ?? []) : scopes.plugins
    const enabled =
      space.plugins.enabled.includes(pack.source) ||
      (!space.plugins.disabled.includes(pack.source) &&
        installed.some((plugin) => plugin.id === pack.source && plugin.enabledInBase))
    if (enabled) agents.add('claude')
  }
  return AGENT_KINDS.filter((agent) => agents.has(agent))
}
