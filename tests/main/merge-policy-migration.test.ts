import { describe, expect, it } from 'vitest'
import { migrateSpaceMergePolicy } from '../../src/main/merge-policy-migration'
import { defaultState, normalizeState } from '../../src/main/store'
import {
  MERGE_POLICIES,
  type AppState,
  type MergePolicy,
  type Project
} from '../../src/shared/types'

type OldSpace = { id: string; policy?: MergePolicy }
type OldProject = { id: string; spaceId: string; override?: MergePolicy }

function oldState(spaces: OldSpace[], projects: OldProject[]): AppState {
  const state = defaultState()
  const template = state.spaces[0]
  state.spaces = spaces.map(({ id, policy }) => {
    const space = { ...structuredClone(template), id, slug: id, name: id }
    if (policy) Reflect.set(space, 'mergePolicy', policy)
    return space
  })
  Reflect.deleteProperty(state.settings, 'mergePolicy')
  state.projects = projects.map(({ id, spaceId, override }): Project => ({
    id,
    spaceId,
    name: id,
    slug: id,
    repoPath: `/repos/${id}`,
    secrets: [],
    overrides: override ? { mergePolicy: override } : {}
  }))
  return state
}

// How a project's policy was resolved while spaces carried one.
function oldEffective(state: AppState): Record<string, MergePolicy> {
  return Object.fromEntries(
    state.projects.map((project) => {
      const space = state.spaces.find(({ id }) => id === project.spaceId)
      const spacePolicy = MERGE_POLICIES.find(
        (policy) => space && policy === Reflect.get(space, 'mergePolicy')
      )
      return [project.id, project.overrides.mergePolicy ?? spacePolicy ?? 'pr']
    })
  )
}

function newEffective(state: AppState): Record<string, MergePolicy> {
  return Object.fromEntries(
    state.projects.map((project) => [
      project.id,
      project.overrides.mergePolicy ?? state.settings.mergePolicy
    ])
  )
}

function migrated(state: AppState): AppState {
  const before = oldEffective(state)
  migrateSpaceMergePolicy(state)
  expect(newEffective(state)).toEqual(before)
  for (const space of state.spaces) expect(space).not.toHaveProperty('mergePolicy')
  return state
}

const overrides = (state: AppState): Record<string, MergePolicy | undefined> =>
  Object.fromEntries(state.projects.map(({ id, overrides }) => [id, overrides.mergePolicy]))

describe('moving the merge policy from spaces to Settings', () => {
  it('makes the policy most projects follow the default and keeps every project on its own', () => {
    const state = migrated(
      oldState(
        [
          { id: 'auto', policy: 'pr-auto' },
          { id: 'hand', policy: 'manual' },
          { id: 'empty', policy: 'direct' }
        ],
        [
          { id: 'a1', spaceId: 'auto' },
          { id: 'a2', spaceId: 'auto' },
          { id: 'a3', spaceId: 'auto', override: 'manual' },
          { id: 'h1', spaceId: 'hand' },
          { id: 'h2', spaceId: 'hand', override: 'direct' }
        ]
      )
    )
    expect(state.settings.mergePolicy).toBe('pr-auto')
    expect(overrides(state)).toEqual({
      a1: undefined,
      a2: undefined,
      a3: 'manual',
      h1: 'manual',
      h2: 'direct'
    })
  })

  it('falls back to pull requests on a tie', () => {
    const state = migrated(
      oldState(
        [
          { id: 'hand', policy: 'manual' },
          { id: 'direct', policy: 'direct' }
        ],
        [
          { id: 'h', spaceId: 'hand' },
          { id: 'd', spaceId: 'direct' }
        ]
      )
    )
    expect(state.settings.mergePolicy).toBe('pr')
    expect(overrides(state)).toEqual({ h: 'manual', d: 'direct' })
  })

  it('falls back to pull requests with no projects', () => {
    const state = migrated(oldState([{ id: 'hand', policy: 'manual' }], []))
    expect(state.settings.mergePolicy).toBe('pr')
  })

  it('counts a space without a policy as pull requests', () => {
    const state = migrated(
      oldState(
        [{ id: 'old' }, { id: 'hand', policy: 'manual' }],
        [
          { id: 'o1', spaceId: 'old' },
          { id: 'o2', spaceId: 'old' },
          { id: 'h', spaceId: 'hand' }
        ]
      )
    )
    expect(state.settings.mergePolicy).toBe('pr')
    expect(overrides(state)).toEqual({ o1: undefined, o2: undefined, h: 'manual' })
  })

  it('runs only while a space still carries a policy', () => {
    const state = normalizeState(
      oldState(
        [{ id: 'hand', policy: 'manual' }],
        [
          { id: 'p', spaceId: 'hand' },
          { id: 'q', spaceId: 'hand', override: 'pr' }
        ]
      )
    )
    expect(state.settings.mergePolicy).toBe('manual')
    state.settings.mergePolicy = 'direct'
    const again = normalizeState(state)
    expect(again.settings.mergePolicy).toBe('direct')
    expect(overrides(again)).toEqual({ p: undefined, q: 'pr' })
  })

  it('gives a state saved before any merge policy the pull request default', () => {
    const state = normalizeState(oldState([{ id: 'old' }], [{ id: 'p', spaceId: 'old' }]))
    expect(state.settings.mergePolicy).toBe('pr')
    expect(overrides(state)).toEqual({ p: undefined })
  })
})
