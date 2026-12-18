import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isQuiet,
  QUIET_CHECK_MS,
  QUIET_TURN_GAP_MS,
  watchQuiet
} from '../../src/main/self-update/quiet'

const now = Date.parse('2026-11-19T12:00:00Z')
const quiet = {
  tasks: [],
  lastActiveAt: [now - QUIET_TURN_GAP_MS],
  working: false,
  draft: false,
  now
}

describe('isQuiet', () => {
  it('is quiet with no work, no recent turn and no draft', () => {
    expect(isQuiet(quiet)).toBe(true)
    expect(isQuiet({ ...quiet, lastActiveAt: [] })).toBe(true)
  })

  it.each([
    ['a task building', { tasks: [{ step: 'building', status: 'running' }] }],
    ['a task checking', { tasks: [{ step: 'checking', status: 'waits-until' }] }],
    ['a session active in the last 15 minutes', { lastActiveAt: [now - QUIET_TURN_GAP_MS + 1] }],
    ['a session working', { working: true }],
    ['an unsent draft', { draft: true }]
  ] as const)('is not quiet with %s', (_name, change) => {
    expect(isQuiet({ ...quiet, ...change })).toBe(false)
  })

  it('does not wait for tasks that are put aside, stuck, ready or merged', () => {
    expect(
      isQuiet({
        ...quiet,
        tasks: [
          { step: 'building', status: 'put-aside' },
          { step: 'checking', status: 'stuck' },
          { step: 'ready', status: 'idle' },
          { step: 'merged', status: 'idle' }
        ]
      })
    ).toBe(true)
  })
})

describe('watchQuiet', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('installs at the first quiet check once an update is ready, and not after it stops', () => {
    let ready = false
    let isQuietNow = false
    const install = vi.fn()
    const stop = watchQuiet({ ready: () => ready, quiet: () => isQuietNow, install })
    vi.advanceTimersByTime(QUIET_CHECK_MS)
    ready = true
    vi.advanceTimersByTime(QUIET_CHECK_MS)
    expect(install).not.toHaveBeenCalled()
    isQuietNow = true
    vi.advanceTimersByTime(QUIET_CHECK_MS)
    expect(install).toHaveBeenCalledTimes(1)
    stop()
    vi.advanceTimersByTime(QUIET_CHECK_MS * 3)
    expect(install).toHaveBeenCalledTimes(1)
  })
})
