import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConsoleDigest } from '../../src/main/dev-server/console-digest'
import { AgentNotes } from '../../src/main/dev-server/agent-notes'
import { defaultState } from '../../src/main/store'
import { sessionOf, taskOf } from '../fixtures/session'

const url = 'http://localhost:3000/page'
let state: ReturnType<typeof defaultState>
let digest: ConsoleDigest
const deliver = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  deliver.mockClear()
  state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = ['a', 'b'].map((id) =>
    sessionOf(id, {
      taskId: 'task',
      preview: { url, open: true, device: null, placement: 'panel' }
    })
  )
  digest = new ConsoleDigest({
    state: () => state,
    notes: { deliver, withdraw: vi.fn(() => false) }
  })
})

afterEach(() => {
  digest.dispose()
  vi.useRealTimers()
})

it('opens a fixed window with the first error and reports repeats once', () => {
  vi.advanceTimersByTime(20_000)
  digest.record('a', url, 'Uncaught failure')
  vi.advanceTimersByTime(29_000)
  digest.record('a', url, 'Uncaught failure')
  digest.record('a', url, 'Uncaught (in promise) rejection')
  expect(deliver).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1_000)
  expect(deliver).toHaveBeenCalledTimes(1)
  expect(deliver).toHaveBeenCalledWith('a', expect.stringContaining('2 × "Uncaught failure"'))
  expect(deliver.mock.calls[0][1]).toContain('1 × "Uncaught (in promise) rejection"')
  vi.advanceTimersByTime(60_000)
  expect(deliver).toHaveBeenCalledTimes(1)
  digest.record('a', url, 'Uncaught failure')
  vi.advanceTimersByTime(30_000)
  expect(deliver).toHaveBeenLastCalledWith('a', expect.stringContaining('1 × "Uncaught failure"'))
})

it('keeps independent session windows', () => {
  digest.record('a', url, 'a')
  vi.advanceTimersByTime(10_000)
  digest.record('b', url, 'b')
  vi.advanceTimersByTime(20_000)
  expect(deliver).toHaveBeenCalledTimes(1)
  expect(deliver.mock.calls[0][0]).toBe('a')
  vi.advanceTimersByTime(10_000)
  expect(deliver).toHaveBeenCalledTimes(2)
  expect(deliver.mock.calls[1][0]).toBe('b')
})

it('caps distinct truncated texts, still counting repeats after reaching the cap', () => {
  digest.record('a', url, 'x'.repeat(800))
  digest.record('a', url, 'x'.repeat(600))
  for (let i = 0; i < 20; i++) digest.record('a', url, `error ${i}`)
  digest.record('a', url, 'error 0')
  vi.advanceTimersByTime(30_000)
  const text = deliver.mock.calls[0][1] as string
  expect(text).toContain(`2 × "${'x'.repeat(500)}"`)
  expect(text).not.toContain('x'.repeat(501))
  expect(text).toContain('2 × "error 0"')
  expect(text.split('\n- ')).toHaveLength(11)
  expect(text).not.toContain('"error 9"')
})

it('excludes outside pages, frontend sessions, missing sessions and closed previews', () => {
  digest.record('a', 'https://example.com', 'outside')
  digest.record('missing', url, 'missing')
  state.sessions[0].frontend = true
  digest.record('a', url, 'frontend')
  state.sessions[1].preview = null
  digest.record('b', url, 'closed')
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(30_000)
  expect(deliver).not.toHaveBeenCalled()
})

it.each(['removed', 'frontend', 'closed', 'outside'] as const)(
  'drops pending windows when %s',
  (change) => {
    digest.record('a', url, 'stale')
    if (change === 'removed') state.sessions = []
    if (change === 'frontend') state.sessions[0].frontend = true
    if (change === 'closed') state.sessions[0].preview = null
    if (change === 'outside')
      state.sessions[0].preview = {
        url: 'https://example.com',
        open: true,
        device: null,
        placement: 'panel'
      }
    digest.reconcile()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(30_000)
    expect(deliver).not.toHaveBeenCalled()
  }
)

it('rechecks eligibility at delivery and clears timers on forget and shutdown', () => {
  digest.record('a', url, 'a')
  state.sessions[0].frontend = true
  vi.advanceTimersByTime(30_000)
  expect(deliver).not.toHaveBeenCalled()
  digest.record('b', url, 'b')
  digest.forget('b')
  expect(vi.getTimerCount()).toBe(0)
  digest.record('b', url, 'b')
  digest.dispose()
  expect(vi.getTimerCount()).toBe(0)
})

it('merges distinct errors and counts into one bounded summary for an idle agent', () => {
  let takeNotes = (): string[] => []
  const notes = new AgentNotes({
    isWorking: () => false,
    enqueue: vi.fn(),
    beforeTurn: (callback) => {
      takeNotes = () => callback('a', ['user'], false)
      return () => {}
    }
  })
  digest.dispose()
  digest = new ConsoleDigest({ state: () => state, notes })
  for (let count = 1; count <= 20; count++) {
    for (let i = 0; i < count; i++) digest.record('a', url, 'repeat')
    digest.record('a', url, `distinct ${count}`)
    vi.advanceTimersByTime(30_000)
  }
  const held = takeNotes()
  expect(held).toEqual([expect.stringContaining('210 × "repeat"')])
  expect(held[0]).toContain('1 × "distinct 1"')
  expect(held[0]).toContain('1 × "distinct 9"')
  expect(held[0]).not.toContain('"distinct 10"')
  expect(held[0].split('\n- ')).toHaveLength(11)
  digest.record('a', url, 'after turn')
  vi.advanceTimersByTime(30_000)
  expect(takeNotes()).toEqual([expect.stringContaining('1 × "after turn"')])
  expect(takeNotes()).toEqual([])
  notes.dispose()
})
