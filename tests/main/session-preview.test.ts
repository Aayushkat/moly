import { describe, expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { previewSessionIds } from '../../src/shared/session-preview'
import { sessionOf, taskOf } from '../fixtures/session'

describe('session browser selection', () => {
  it('disposes browsers for removed or archived sessions and deleted tasks', () => {
    const state = defaultState()
    state.tasks = [taskOf('task')]
    state.sessions = [
      sessionOf('one', { taskId: 'task' }),
      sessionOf('archived', { taskId: 'task', archivedAt: 'today' }),
      sessionOf('removing', { taskId: 'task', removing: true }),
      sessionOf('previous', { taskId: 'task', supersededBy: 'one' }),
      sessionOf('orphan', { taskId: 'deleted' })
    ]
    expect(previewSessionIds(state)).toEqual(new Set(['one']))
    state.sessions = []
    expect(previewSessionIds(state)).toEqual(new Set())
  })
})
