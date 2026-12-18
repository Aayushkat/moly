import { beforeEach, expect, it, vi } from 'vitest'
import { AgentNotes, MAX_NOTE_WAKES_WITHOUT_HUMAN } from '../../src/main/dev-server/agent-notes'
import type { SessionManager } from '../../src/main/agents/session-manager'
import type { TurnOrigin } from '../../src/shared/types'

type BeforeTurn = Parameters<SessionManager['beforeTurn']>[0]

let working: boolean
let beforeTurn: BeforeTurn
let enqueue: ReturnType<typeof vi.fn<SessionManager['enqueue']>>
let notes: AgentNotes

beforeEach(() => {
  working = false
  enqueue = vi.fn<SessionManager['enqueue']>(() => Promise.resolve({ queued: true }))
  notes = new AgentNotes({
    isWorking: () => working,
    enqueue,
    beforeTurn: (cb) => {
      beforeTurn = cb
      return () => {}
    }
  })
})

const turn = (origins: TurnOrigin[] = ['message']): string[] => beforeTurn('a', origins, false)

it('queues a note for a working agent, up to the cap until the author writes', () => {
  working = true
  for (let i = 0; i <= MAX_NOTE_WAKES_WITHOUT_HUMAN; i++) notes.deliver('a', `note ${i}`)
  expect(enqueue).toHaveBeenCalledTimes(MAX_NOTE_WAKES_WITHOUT_HUMAN)
  expect(enqueue).toHaveBeenCalledWith('a', { origin: 'message', text: 'note 0', startsTurn: true })
  expect(turn()).toEqual([`note ${MAX_NOTE_WAKES_WITHOUT_HUMAN}`])
  turn(['user'])
  notes.deliver('a', 'again')
  expect(enqueue).toHaveBeenCalledTimes(MAX_NOTE_WAKES_WITHOUT_HUMAN + 1)
})

it('holds a note for an idle agent until its next turn, once', () => {
  notes.deliver('a', 'stopped')
  notes.deliver('a', 'stopped')
  expect(enqueue).not.toHaveBeenCalled()
  expect(turn()).toEqual(['stopped'])
  expect(turn()).toEqual([])
})

it('withdraws a held note that is no longer true', () => {
  notes.deliver('a', 'stopped')
  notes.withdraw('a', 'stopped')
  expect(turn()).toEqual([])
})

it('drops held notes of a session that ended', () => {
  notes.deliver('a', 'stopped')
  notes.reconcile(new Set(['b']))
  expect(turn()).toEqual([])
})
