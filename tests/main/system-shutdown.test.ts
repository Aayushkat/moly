import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { onSystemShutdown } from '../../src/main/system-shutdown'

function fixture(working: boolean): {
  powerMonitor: EventEmitter
  window: EventEmitter
  handler: ReturnType<typeof vi.fn<() => void>>
  workRunning: () => boolean
} {
  return {
    powerMonitor: new EventEmitter(),
    window: new EventEmitter(),
    handler: vi.fn<() => void>(),
    workRunning: () => working
  }
}

it('macOS stops on the powerMonitor shutdown only, until unsubscribed', () => {
  const f = fixture(true)
  const unsubscribe = onSystemShutdown('mac', f, f.handler)
  expect(f.window.listenerCount('query-session-end')).toBe(0)
  f.powerMonitor.emit('shutdown')
  expect(f.handler).toHaveBeenCalledOnce()
  unsubscribe()
  expect(f.powerMonitor.listenerCount('shutdown')).toBe(0)
})

it.each([
  [true, 1],
  [false, 0]
])('Windows stops when the session ends and holds it while work runs (%s)', (working, holds) => {
  const f = fixture(working)
  const unsubscribe = onSystemShutdown('windows', f, f.handler)
  expect(f.powerMonitor.listenerCount('shutdown')).toBe(0)
  const event = { preventDefault: vi.fn() }
  f.window.emit('query-session-end', event)
  expect(event.preventDefault).toHaveBeenCalledTimes(holds)
  expect(f.handler).toHaveBeenCalledOnce()
  unsubscribe()
  expect(f.window.listenerCount('query-session-end')).toBe(0)
})
