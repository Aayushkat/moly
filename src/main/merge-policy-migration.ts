import { MERGE_POLICIES, type AppState, type MergePolicy, type Space } from '../shared/types'

// A space without the field followed the old built-in default.
function legacyPolicy(space: Space): MergePolicy {
  return MERGE_POLICIES.find((policy) => policy === Reflect.get(space, 'mergePolicy')) ?? 'pr'
}

function mostUsed(counts: Map<MergePolicy, number>): MergePolicy {
  const [first, second] = [...counts].sort((a, b) => b[1] - a[1])
  return first && first[1] !== second?.[1] ? first[0] : 'pr'
}

// Spaces once held the merge policy. The one most projects followed becomes the default in
// Settings, and every other project keeps its space's policy as its own, so none changes.
export function migrateSpaceMergePolicy(state: AppState): void {
  if (!state.spaces.some((space) => Object.hasOwn(space, 'mergePolicy'))) return
  const spacePolicies = new Map(state.spaces.map((space) => [space.id, legacyPolicy(space)]))
  const counts = new Map<MergePolicy, number>()
  for (const project of state.projects) {
    const policy = spacePolicies.get(project.spaceId)
    if (policy) counts.set(policy, (counts.get(policy) ?? 0) + 1)
  }
  const defaultPolicy = mostUsed(counts)
  state.settings.mergePolicy = defaultPolicy
  for (const project of state.projects) {
    const policy = spacePolicies.get(project.spaceId)
    if (policy && policy !== defaultPolicy) project.overrides.mergePolicy ??= policy
  }
  for (const space of state.spaces) Reflect.deleteProperty(space, 'mergePolicy')
}
