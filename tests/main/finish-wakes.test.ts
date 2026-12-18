import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'
import { FinishWakes, FINISH_WAKE_WINDOW_MS } from '../../src/main/comms/finish-wakes'
import { MessageGuard } from '../../src/main/comms/guard'
import type { SessionManager } from '../../src/main/agents/session-manager'
import { defaultState } from '../../src/main/store'
import { sessionOf } from '../fixtures/session'

vi.mock('electron', () => ({ app: { getPath: () => '/app/data' } }))

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function fixture(): {
  state: ReturnType<typeof defaultState>
  sessions: { enqueue: Mock<SessionManager['enqueue']>; notice: Mock }
  guard: MessageGuard
  wakes: FinishWakes
  finish: (id: string, creator?: string) => void
} {
  const state = defaultState()
  state.sessions.push(sessionOf('creator'), sessionOf('other'))
  const sessions = {
    enqueue: vi.fn<SessionManager['enqueue']>(async () => ({ queued: true })),
    notice: vi.fn()
  }
  const guard = new MessageGuard()
  const wakes = new FinishWakes({ store: { get: () => state }, sessions, guard })
  function finish(id: string, creator = 'creator'): void {
    state.pendingPrompts.push({
      id,
      sessionId: creator,
      text: `Result ${id}`,
      status: 'queued',
      createdAt: '',
      origin: 'message',
      fromSessionId: id,
      startsTurn: false,
      images: []
    })
    wakes.add(creator, id)
  }
  return { state, sessions, guard, wakes, finish }
}

it('coalesces ten results into one wake to their creator after a fixed window', async () => {
  const f = fixture()
  f.finish('0')
  await vi.advanceTimersByTimeAsync(2000)
  for (let i = 1; i < 10; i++) f.finish(String(i))
  await vi.advanceTimersByTimeAsync(999)
  expect(f.sessions.enqueue).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(f.sessions.enqueue).toHaveBeenCalledTimes(1)
  const [id, input] = f.sessions.enqueue.mock.calls[0] ?? []
  expect(id).toBe('creator')
  expect(input).toMatchObject({ startsTurn: true, origin: 'message' })
  for (let i = 0; i < 10; i++) expect(input?.text).toContain(`Result ${i}`)
})

it('lists only results still queued and skips an empty batch without spending a wake', async () => {
  const f = fixture()
  f.finish('consumed')
  f.finish('waiting')
  f.state.pendingPrompts[0].status = 'dispatched'
  await vi.advanceTimersByTimeAsync(FINISH_WAKE_WINDOW_MS)
  expect(f.sessions.enqueue.mock.calls[0]?.[1].text).toContain('Result waiting')
  expect(f.sessions.enqueue.mock.calls[0]?.[1].text).not.toContain('Result consumed')
  f.sessions.enqueue.mockClear()
  f.finish('gone')
  f.state.pendingPrompts = []
  await vi.advanceTimersByTimeAsync(FINISH_WAKE_WINDOW_MS)
  expect(f.sessions.enqueue).not.toHaveBeenCalled()
})

it('caps finish wakes at thirty independently of message wakes and resets after a human or removal', async () => {
  const f = fixture()
  for (let i = 0; i < 8; i++) expect(f.guard.reserveWake('creator')).not.toBeNull()
  expect(f.guard.reserveWake('creator')).toBeNull()
  for (let i = 0; i < 31; i++) {
    f.finish(String(i))
    await vi.advanceTimersByTimeAsync(FINISH_WAKE_WINDOW_MS)
  }
  expect(f.sessions.enqueue).toHaveBeenCalledTimes(30)
  expect(f.state.pendingPrompts).toHaveLength(31)
  expect(f.sessions.notice).toHaveBeenCalledWith('creator', expect.stringContaining('(30)'))
  f.guard.humanPrompted('creator')
  f.finish('reset')
  await vi.advanceTimersByTimeAsync(FINISH_WAKE_WINDOW_MS)
  expect(f.sessions.enqueue).toHaveBeenCalledTimes(31)
  f.guard.removed(new Set(['creator']))
  expect(f.guard.reserveFinishWake('creator')).not.toBeNull()
})

it('keeps separate creator windows and clears timers on removal and disposal', async () => {
  const f = fixture()
  f.finish('a')
  f.finish('b', 'other')
  expect(vi.getTimerCount()).toBe(2)
  f.wakes.removed(new Set(['creator']))
  expect(vi.getTimerCount()).toBe(1)
  await vi.advanceTimersByTimeAsync(FINISH_WAKE_WINDOW_MS)
  expect(f.sessions.enqueue).toHaveBeenCalledWith('other', expect.anything())
  f.finish('c')
  f.wakes.dispose()
  f.finish('late')
  expect(vi.getTimerCount()).toBe(0)
})

it('releases a failed enqueue reservation and reports the error', async () => {
  const f = fixture()
  f.sessions.enqueue.mockRejectedValueOnce(new Error('unavailable'))
  f.finish('a')
  await vi.advanceTimersByTimeAsync(FINISH_WAKE_WINDOW_MS)
  expect(f.sessions.notice).toHaveBeenCalledWith('creator', expect.stringContaining('unavailable'))
  for (let i = 0; i < 30; i++) expect(f.guard.reserveFinishWake('creator')).not.toBeNull()
  expect(f.guard.reserveFinishWake('creator')).toBeNull()
})
