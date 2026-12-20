import { expect, it } from 'vitest'
import { handOn } from '../../src/main/agents/hand-on'
import { defaultState } from '../../src/main/store'
import type { PendingPrompt } from '../../src/shared/types'
import { sessionOf } from '../fixtures/session'

it('a superseded session keeps no failed turn or failed prompt', () => {
  const state = defaultState()
  state.sessions.push(sessionOf('a', { failedTurn: { id: 'f', action: 'resend' } }), sessionOf('b'))
  const prompt = (id: string, status: PendingPrompt['status']): PendingPrompt => ({
    id,
    sessionId: 'a',
    text: id,
    status,
    images: [],
    createdAt: '',
    origin: 'user',
    fromSessionId: null,
    startsTurn: true
  })
  state.pendingPrompts.push(prompt('failed', 'failed'), prompt('queued', 'queued'))
  handOn(state, 'a', 'b')
  expect(state.sessions[0]).toMatchObject({ supersededBy: 'b', failedTurn: null })
  expect(state.pendingPrompts.map(({ id }) => id)).toEqual(['queued'])
})
