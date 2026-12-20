import { describe, expect, it } from 'vitest'
import { migrateSpaceSkillFlow } from '../../src/main/skill-flow-migration'
import { defaultState, normalizeState } from '../../src/main/store'
import type { AppState, Project } from '../../src/shared/types'

type OldSpace = { id: string; flow?: string | null }

function oldState(spaces: OldSpace[], projectSpaces: string[]): AppState {
  const state = defaultState()
  const template = state.spaces[0]
  state.spaces = spaces.map(({ id, flow }) => {
    const space = { ...structuredClone(template), id, slug: id, name: id }
    if (flow !== undefined) Reflect.set(space, 'skillFlowId', flow)
    return space
  })
  Reflect.deleteProperty(state.settings, 'newSessionSkillFlowId')
  state.projects = projectSpaces.map((spaceId, index): Project => ({
    id: `p${index}`,
    spaceId,
    name: `p${index}`,
    slug: `p${index}`,
    repoPath: `/repos/p${index}`,
    secrets: [],
    overrides: {}
  }))
  return state
}

function migrated(state: AppState): string | null {
  migrateSpaceSkillFlow(state)
  for (const space of state.spaces) expect(space).not.toHaveProperty('skillFlowId')
  return state.settings.newSessionSkillFlowId
}

describe('moving the skill flow for new sessions from spaces to Settings', () => {
  it('takes the flow of the space with the most projects among spaces that have one', () => {
    const state = oldState(
      [
        { id: 'busy', flow: null },
        { id: 'build', flow: 'build' },
        { id: 'ship', flow: 'ship' }
      ],
      ['busy', 'busy', 'busy', 'build', 'ship', 'ship']
    )
    expect(migrated(state)).toBe('ship')
  })

  it('keeps the first space on a tie', () => {
    expect(
      migrated(
        oldState(
          [
            { id: 'a', flow: 'first' },
            { id: 'b', flow: 'second' }
          ],
          ['a', 'b']
        )
      )
    ).toBe('first')
  })

  it('takes a flow from a space without projects when no other space has one', () => {
    expect(migrated(oldState([{ id: 'a' }, { id: 'b', flow: 'only' }], ['a']))).toBe('only')
  })

  it('chooses none when no space had a flow', () => {
    expect(migrated(oldState([{ id: 'a', flow: null }], ['a']))).toBeNull()
  })

  it('keeps a choice already stored and still drops the space fields', () => {
    const state = oldState([{ id: 'a', flow: 'build' }], ['a'])
    state.settings.newSessionSkillFlowId = null
    expect(migrated(state)).toBeNull()
  })

  it('runs only while a space still carries a flow', () => {
    const state = normalizeState(oldState([{ id: 'a', flow: 'build' }], ['a']))
    expect(state.settings.newSessionSkillFlowId).toBe('build')
    state.settings.newSessionSkillFlowId = null
    expect(normalizeState(state).settings.newSessionSkillFlowId).toBeNull()
  })
})
