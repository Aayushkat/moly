import { expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { lastOpenedSession, switcherOrder } from '../../src/shared/selection'
import type { AppState } from '../../src/shared/types'
import { sessionOf, taskOf } from '../fixtures/session'

it('scope history skips deleted, removing and unrelated sessions without using agent activity', () => {
  const state = defaultState()
  state.tasks = [taskOf('task'), taskOf('other')]
  state.sessions = [
    sessionOf('busy', { taskId: 'task', lastActiveAt: '2099-01-01' }),
    sessionOf('opened', { taskId: 'task' }),
    sessionOf('removing', { taskId: 'task', removing: true }),
    sessionOf('other', { taskId: 'other' })
  ]
  expect(
    lastOpenedSession(state, ['missing', 'removing', 'other', 'opened', 'busy'], { taskId: 'task' })
  ).toBe('opened')
})

it('skips archived sessions in operator history', () => {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [
    sessionOf('archived', { taskId: 'task', archivedAt: '2026-01-01' }),
    sessionOf('live', { taskId: 'task' })
  ]
  expect(lastOpenedSession(state, ['archived', 'live'], { taskId: 'task' })).toBe('live')
})

it('follows remembered compaction predecessors to the live successor', () => {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [
    sessionOf('old', { taskId: 'task', supersededBy: 'middle' }),
    sessionOf('middle', { taskId: 'task', supersededBy: 'live' }),
    sessionOf('live', { taskId: 'task' }),
    sessionOf('busy', { taskId: 'task', lastActiveAt: '2099-01-01' })
  ]
  expect(lastOpenedSession(state, ['old', 'busy'], { taskId: 'task' })).toBe('live')
})

it.each(['task', 'space'])('falls back to the most recently active session in a %s', (scope) => {
  const state = defaultState()
  state.projects = [
    {
      id: 'project',
      spaceId: state.spaces[0].id,
      name: 'p',
      slug: 'p',
      repoPath: '/p',
      secrets: [],
      overrides: {}
    }
  ]
  state.tasks = [taskOf('task')]
  state.sessions = [
    sessionOf('older', { taskId: 'task', lastActiveAt: '2025-01-01' }),
    sessionOf('recent', { taskId: 'task', lastActiveAt: '2026-01-01' }),
    sessionOf('archived', { taskId: 'task', archivedAt: '2026-01-01', lastActiveAt: '2099-01-01' }),
    sessionOf('predecessor', { taskId: 'task', supersededBy: 'older', lastActiveAt: '2099-01-01' })
  ]
  expect(
    lastOpenedSession(
      state,
      [],
      scope === 'task' ? { taskId: 'task' } : { spaceId: state.spaces[0].id }
    )
  ).toBe('recent')
})

function spaceState(): AppState {
  const state = defaultState()
  state.projects = ['here', 'there'].map((id) => ({
    id,
    spaceId: id === 'here' ? state.spaces[0].id : 'other-space',
    name: id,
    slug: id,
    repoPath: `/${id}`,
    secrets: [],
    overrides: {}
  }))
  state.tasks = [taskOf('task', { projectId: 'here' }), taskOf('elsewhere', { projectId: 'there' })]
  return state
}

it('orders a space by what was viewed last, the open session first, then by activity', () => {
  const state = spaceState()
  state.sessions = [
    sessionOf('busy', { taskId: 'task', lastActiveAt: '2099-01-01' }),
    sessionOf('quiet', { taskId: 'task', lastActiveAt: '2025-01-01' }),
    sessionOf('previous', { taskId: 'task', lastActiveAt: '2024-01-01' }),
    sessionOf('open', { taskId: 'task', lastActiveAt: '2024-01-01' })
  ]
  expect(switcherOrder(state, ['open', 'previous'], state.spaces[0].id)).toEqual([
    'open',
    'previous',
    'busy',
    'quiet'
  ])
})

it('lists only live sessions of the space, a compacted one once as its successor', () => {
  const state = spaceState()
  state.sessions = [
    sessionOf('archived', { taskId: 'task', archivedAt: '2026-01-01', lastActiveAt: '2099-01-01' }),
    sessionOf('removing', { taskId: 'task', removing: true }),
    sessionOf('foreign', { taskId: 'elsewhere', lastActiveAt: '2099-01-01' }),
    sessionOf('old', { taskId: 'task', supersededBy: 'live' }),
    sessionOf('live', { taskId: 'task' }),
    sessionOf('open', { taskId: 'task' })
  ]
  expect(
    switcherOrder(state, ['open', 'archived', 'foreign', 'old', 'live'], state.spaces[0].id)
  ).toEqual(['open', 'live'])
})
