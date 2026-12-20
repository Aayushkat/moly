import { defaultState } from '../../src/main/store'
import { beforeEach, expect, it, vi } from 'vitest'
import { replyToSessions } from '../../src/renderer/src/board-answers'
import type { BulkRecipient } from '../../src/renderer/src/board-model'
import { useMoly } from '../../src/renderer/src/store'
import { sessionOf, taskOf } from '../fixtures/session'

const initial = useMoly.getState()
beforeEach(() => useMoly.setState(initial, true))

const recipient = (sessionId: string, answers = false): BulkRecipient => ({
  sessionId,
  name: sessionId,
  worktree: sessionId,
  answers
})

it('sends the text to each recipient once and returns the ones that failed with their message', async () => {
  const send = vi.fn(async (sessionId: string) => {
    if (sessionId === 'b')
      throw new Error(
        "Error invoking remote method 'sendPrompt': Error: Session b is being removed"
      )
    if (sessionId === 'c') throw 'offline'
    return {}
  })

  const failed = await replyToSessions(
    [recipient('a'), recipient('b'), recipient('c', true), recipient('a')],
    'commit',
    send
  )

  expect(send.mock.calls).toEqual([
    ['a', 'commit'],
    ['b', 'commit'],
    ['c', 'commit']
  ])
  expect(failed).toEqual([
    { recipient: recipient('b'), message: 'Session b is being removed' },
    { recipient: recipient('c', true), message: 'offline' }
  ])
})

it('notes the warning a receipt carries for its session', async () => {
  const state = defaultState()
  state.tasks.push(taskOf('task'))
  state.sessions.push(
    sessionOf('a', { taskId: 'task' }),
    sessionOf('busy', { taskId: 'task', status: 'running' })
  )
  useMoly.setState({ state })

  await replyToSessions([recipient('a')], 'go', async () => ({
    warning: 'another-agent-active'
  }))

  expect(useMoly.getState().warned).toEqual(['a'])
})
