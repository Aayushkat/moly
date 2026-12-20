import { defaultState } from '../../src/main/store'
import type { AppState, LimitSnapshot } from '../../src/shared/types'

export function startState(): AppState {
  const state = defaultState()
  const space = state.spaces[0]
  state.projects = [
    {
      id: 'p',
      name: 'Project',
      slug: 'p',
      repoPath: '/repo',
      spaceId: space.id,
      secrets: [],
      overrides: {}
    }
  ]
  space.identity.claudeAccountIds = ['a', 'b']
  state.aiAccounts = ['a', 'b'].map((id) => ({
    id,
    label: id.toUpperCase(),
    vendor: 'claude',
    configDir: `/${id}`,
    email: null,
    createdAt: ''
  }))
  return state
}

export function startLimits(): LimitSnapshot[] {
  return ['a', 'b'].map((accountId, index) => ({
    accountId,
    fiveHour: { usedPct: index ? 20 : 10, resetsAt: '2030-01-01T10:00:00Z' },
    weekly: { usedPct: index ? 30 : 100, resetsAt: '2030-01-05T10:00:00Z' },
    fetchedAt: '2026-11-14T00:00:00Z',
    source: 'live-event',
    stale: false
  }))
}
