import { vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { useMoly } from '../../src/renderer/src/store'
import type { AppState } from '../../src/shared/types'
import { mockMoly } from './dom'
import { sessionOf, taskOf } from './session'

export function showStateWithChat(patch: (state: AppState) => void = () => {}): AppState {
  mockMoly({
    openSession: vi.fn().mockResolvedValue(undefined),
    getOptions: vi.fn().mockResolvedValue([]),
    getSessionIdentity: vi.fn().mockResolvedValue(null)
  })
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
  state.tasks = [taskOf('task', { projectId: 'project' })]
  state.sessions = [sessionOf('chat', { taskId: 'task' })]
  patch(state)
  useMoly.setState({ ...useMoly.getInitialState(), state, chats: { chat: [] } })
  return state
}
