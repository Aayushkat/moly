import { expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { handoffTargets } from '../../src/shared/handoff'
import { sessionOf, taskOf } from '../fixtures/session'

function setup(): ReturnType<typeof defaultState> {
  const state = defaultState()
  state.projects = [
    {
      id: 'project',
      spaceId: state.spaces[0].id,
      name: 'Repo',
      slug: 'repo',
      repoPath: '/repo',
      secrets: [],
      overrides: {}
    }
  ]
  state.tasks = [taskOf('task')]
  return state
}
const claude = sessionOf('s', { taskId: 'task' })

it('lists the other agents in contract order, Grok only with an account', () => {
  const state = setup()
  expect(handoffTargets(state, claude)).toEqual(['codex'])
  state.spaces[0].identity.grokAccountId = 'g'
  expect(handoffTargets(state, claude)).toEqual(['codex', 'grok'])
  expect(handoffTargets(state, { ...claude, agent: 'grok' })).toEqual(['claude', 'codex'])
})

it('follows the project override: it can add Grok, and removing the account removes it', () => {
  const state = setup()
  state.projects[0].overrides = { grokAccountId: 'g' }
  expect(handoffTargets(state, claude)).toEqual(['codex', 'grok'])
  state.projects[0].overrides = {}
  expect(handoffTargets(state, claude)).toEqual(['codex'])
})
