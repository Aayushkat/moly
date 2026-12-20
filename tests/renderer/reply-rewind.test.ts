import { describe, expect, it } from 'vitest'
import { MAX_RECORDS_PER_SESSION, type AgentTurn } from '../../src/shared/checkpoint'
import { replyRewind, type ReplyRef, type RewindChat } from '../../src/renderer/src/reply-rewind'

const chat: RewindChat = {
  id: 's1',
  agent: 'claude',
  status: 'idle',
  recorded: true
}
const chats = [
  { name: 'Coder', status: 'idle' as const },
  { name: 'Reviewer', status: 'idle' as const }
]

function record(id: string, fields: Partial<AgentTurn> = {}): AgentTurn {
  return {
    id,
    taskId: 't1',
    sessionId: 's1',
    frontend: false,
    startedAt: `2026-12-19T10:0${id.slice(-1)}:00Z`,
    endedAt: `2026-12-19T10:0${id.slice(-1)}:30Z`,
    before: `${id}-before`,
    after: `${id}-after`,
    files: [{ path: 'a.ts', before: null, after: { type: 'symlink', target: 'x' } }],
    tooMany: null,
    notCovered: [],
    overlap: [],
    alongside: [],
    reply: '',
    stopReason: 'end_turn',
    error: null,
    revertedAt: null,
    revertedTo: null,
    restore: null,
    ...fields
  }
}

const reply = (turnId: string, fields: Partial<ReplyRef> = {}): ReplyRef => ({
  turnId,
  forkable: true,
  last: false,
  ...fields
})

describe('replyRewind', () => {
  it('offers both actions on a finished reply with a restore point, with its file count', () => {
    expect(replyRewind(reply('r1'), chat, chats, [record('r1', { tooMany: 240 })])).toEqual({
      restore: 'ready',
      fork: 'ready',
      files: 240,
      note: null,
      restored: null
    })
  })

  it('hides Fork in a Grok chat and everything in a chat that saves no restore points', () => {
    const turns = [record('r1')]
    expect(replyRewind(reply('r1'), { ...chat, agent: 'grok' }, chats, turns).fork).toBeNull()
    expect(replyRewind(reply('r1'), { ...chat, recorded: false }, chats, turns)).toMatchObject({
      restore: null,
      fork: null,
      note: null
    })
  })

  it('turns both actions off on a reply still running, by its open record or as the running last reply', () => {
    const running = { restore: 'off', fork: 'off', note: { kind: 'running' } }
    expect(replyRewind(reply('r1'), chat, chats, [record('r1', { endedAt: null })])).toMatchObject(
      running
    )
    expect(
      replyRewind(reply('r2', { last: true }), { ...chat, status: 'running' }, chats, [])
    ).toMatchObject(running)
  })

  it('turns Fork off for a reply without the id a fork names', () => {
    expect(replyRewind(reply('r1', { forkable: false }), chat, chats, [record('r1')]).fork).toBe(
      'off'
    )
  })

  it('turns Restore off while any chat of the task works, naming them', () => {
    const working = [chats[0], { ...chats[1], status: 'running' as const }]
    expect(replyRewind(reply('r1'), chat, working, [record('r1')])).toMatchObject({
      restore: 'off',
      fork: 'ready',
      note: { kind: 'busy', chats: ['Reviewer'] }
    })
  })

  it('says why a reply has no restore point', () => {
    const failed = record('r1', { before: null, error: 'saving the files took more than 5 s' })
    expect(replyRewind(reply('r1'), chat, chats, [failed])).toMatchObject({
      restore: 'off',
      fork: 'ready',
      note: {
        kind: 'noPoint',
        reason: { why: 'failed', message: 'saving the files took more than 5 s' }
      }
    })
    for (const turns of [[record('r1')], [record('r1', { before: null })]])
      expect(replyRewind(reply(turns[0].before ? 'gone' : 'r1'), chat, chats, turns).note).toEqual({
        kind: 'noPoint',
        reason: { why: 'none' }
      })
    const kept = Array.from({ length: MAX_RECORDS_PER_SESSION }, (_, index) => record(`k${index}`))
    expect(
      replyRewind(reply('old', { createdAt: '2026-12-19T09:00:00Z' }), chat, chats, kept).note
    ).toEqual({ kind: 'noPoint', reason: { why: 'dropped', kept: MAX_RECORDS_PER_SESSION } })
  })

  it('marks replies a restore undid and puts its Undo under the first of them in this chat', () => {
    const at = '2026-12-19T11:00:00Z'
    const restore = record('x9', {
      startedAt: at,
      files: [record('a').files[0], record('b').files[0]],
      restore: { covered: ['r2', 'r3', 'o1'], chats: [], untold: [] }
    })
    const turns = [
      record('r1'),
      record('o1', { sessionId: 's2', revertedAt: at }),
      record('r2', { revertedAt: at }),
      record('r3', { revertedAt: at }),
      restore
    ]
    expect(replyRewind(reply('r2'), chat, chats, turns)).toEqual({
      restore: null,
      fork: 'ready',
      files: null,
      note: { kind: 'undone' },
      restored: { restoreId: 'x9', files: 2, at, later: 1 }
    })
    expect(replyRewind(reply('r3'), chat, chats, turns).restored).toBeNull()
    const undoneRestore = turns.map((turn) =>
      turn.id === 'x9' ? { ...turn, revertedAt: '2026-12-19T12:00:00Z' } : turn
    )
    expect(replyRewind(reply('r2'), chat, chats, undoneRestore).restored).toBeNull()
  })
})
