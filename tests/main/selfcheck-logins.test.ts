import { beforeEach, describe, expect, it } from 'vitest'
import {
  loginsOfSpace,
  loginsOutsideSpaces,
  noLoginReason,
  spaceTargets,
  workingAccountIds,
  type LoginFacts
} from '../../src/main/selfcheck/logins'
import { defaultState } from '../../src/main/store'
import {
  defaultLimitId,
  type AccountFreeze,
  type AccountHealth,
  type AppState,
  type Space
} from '../../src/shared/types'

let state: AppState
let atLimit: Set<string>
let health: AccountHealth[]

const facts = (): LoginFacts => ({
  state,
  health,
  limits: {
    snapshot: () => null,
    exhaustedUntil: (id) => (atLimit.has(id) ? Date.now() + 60_000 : null)
  }
})

const addAccount = (id: string, freeze?: AccountFreeze): void => {
  state.aiAccounts.push({
    id,
    vendor: 'claude',
    label: id,
    configDir: `/accounts/${id}`,
    email: null,
    createdAt: '',
    freeze
  })
}

const mark = (id: string, standing: AccountHealth['state']): void => {
  health.push({ kind: 'claude', id, state: standing, detail: null, checkedAt: '' })
}

const addSpace = (id: string, accountIds: string[], isolated = false): Space => {
  const space = { ...structuredClone(state.spaces[0]), id, strictMode: isolated }
  space.identity.claudeAccountIds = accountIds
  state.spaces.push(space)
  return space
}

const frozen = (spaceId: string | null): AccountFreeze => ({ spaceId, until: null })

const outside = (): (string | null)[] => workingAccountIds(loginsOutsideSpaces(facts(), 'claude'))
const within = (space: Space): (string | null)[] =>
  workingAccountIds(loginsOfSpace(facts(), space, 'claude'))
const reason = (): string => noLoginReason('claude', loginsOutsideSpaces(facts(), 'claude'))

beforeEach(() => {
  state = defaultState()
  atLimit = new Set()
  health = []
})

describe('outside any space', () => {
  it('takes the default login first, and an added account once that is signed out or at its limit', () => {
    addAccount('a')
    expect(outside()[0]).toBeNull()
    atLimit.add(defaultLimitId('claude'))
    expect(outside()).toEqual(['a'])
    atLimit.clear()
    mark(defaultLimitId('claude'), 'signed-out')
    expect(outside()).toEqual(['a'])
  })

  it('passes over accounts that are signed out, without a folder, frozen everywhere or at their limit', () => {
    mark(defaultLimitId('claude'), 'signed-out')
    for (const id of ['out', 'missing', 'limited', 'free']) addAccount(id)
    addAccount('frozen', frozen(null))
    mark('out', 'signed-out')
    mark('missing', 'folder-missing')
    atLimit.add('limited')
    expect(outside()).toEqual(['free'])
  })

  it('still tries a login whose status could not be read', () => {
    mark(defaultLimitId('claude'), 'unknown')
    expect(outside()).toEqual([null])
  })

  it('never takes the account of an isolated space, even when a shared space lists it too', () => {
    mark(defaultLimitId('claude'), 'signed-out')
    addAccount('dedicated')
    const isolated = addSpace('isolated', ['dedicated'], true)
    expect(outside()).toEqual([])
    expect(within(isolated)).toEqual(['dedicated'])
    const shared = addSpace('shared', ['dedicated'])
    expect(outside()).toEqual([])
    expect(within(shared)).toEqual([])
    // Its launch refuses an account another space lists.
    expect(within(isolated)).toEqual([])
  })

  it('tells no signed-in account from accounts that are all held back', () => {
    mark(defaultLimitId('claude'), 'signed-out')
    expect(reason()).toBe('Not checked: no signed-in Claude account')
    addAccount('limited')
    atLimit.add('limited')
    expect(reason()).toBe('Not checked: every signed-in Claude account is frozen or at its limit')
  })
})

describe('inside a space', () => {
  it('takes its working accounts, and the default login only when none works', () => {
    addAccount('a')
    addAccount('b')
    const space = addSpace('shared', ['a', 'b'])
    expect(within(space)).toEqual(['a', 'b'])
    mark('a', 'signed-out')
    expect(within(space)).toEqual(['b'])
    mark('b', 'signed-out')
    expect(within(space)).toEqual([null])
  })

  it('never falls back to the default login in an isolated space', () => {
    addAccount('a')
    mark('a', 'signed-out')
    expect(within(addSpace('isolated', ['a'], true))).toEqual([])
    expect(within(addSpace('empty', [], true))).toEqual([])
  })

  it('counts a freeze only in the space it was made for', () => {
    addAccount('a', frozen('one'))
    expect(within(addSpace('one', ['a']))).toEqual([null])
    expect(within(addSpace('two', ['a']))).toEqual(['a'])
  })

  it('leaves out spaces without a working login and keeps what was looked at', () => {
    addAccount('a')
    addAccount('out')
    mark('out', 'signed-out')
    const works = addSpace('works', ['a'])
    const left = addSpace('left', ['out'], true)
    const { targets, logins } = spaceTargets(facts(), [left, works], 'claude')
    expect(targets).toEqual([{ space: works, accountIds: ['a'] }])
    expect(logins.map(({ accountId }) => accountId)).toEqual(['out', 'a'])
  })
})
