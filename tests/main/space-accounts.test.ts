import { expect, it } from 'vitest'
import { spaceAccountIds, spacesHoldingAccount } from '../../src/main/accounts/space-accounts'
import { defaultState } from '../../src/main/store'

it('lists a space Grok account and names every space holding it', () => {
  const state = defaultState()
  state.spaces.push({
    ...structuredClone(state.spaces[0]),
    id: 'other',
    name: 'Other',
    slug: 'other'
  })
  for (const space of state.spaces) space.identity.grokAccountId = 'g1'
  const [first, second] = state.spaces
  expect(spaceAccountIds(state, first).has('g1')).toBe(true)
  expect(spacesHoldingAccount(state, 'g1').map(({ id }) => id)).toEqual([first.id, second.id])
})
