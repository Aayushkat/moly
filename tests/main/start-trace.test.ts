import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StartTrace } from '../../src/main/agents/start-trace'

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
afterEach(() => vi.useRealTimers())

it('sums a phase across its parts, counts a wait that ends elsewhere, and keeps the first moment shown', async () => {
  vi.setSystemTime(new Date('2026-11-15T10:00:00.000Z'))
  const trace = new StartTrace()
  await trace.time('env', async () => {
    vi.advanceTimersByTime(30)
  })
  const waited = trace.begin('guard')
  vi.advanceTimersByTime(500)
  waited()
  trace.shown()
  await expect(
    trace.time('load', async () => {
      vi.advanceTimersByTime(2400)
      throw new Error('load failed')
    })
  ).rejects.toThrow('load failed')
  await trace.time('env', async () => {
    vi.advanceTimersByTime(12)
  })
  trace.shown()
  expect(trace.line({ sessionId: 'session-1', agent: 'claude', ok: false })).toBe(
    '2026-11-15T10:00:00.000Z start session=session-1 agent=claude failed total=2942ms ' +
      'env=42ms guard=500ms load=2400ms shown=530ms'
  )
})

it('says when nothing was shown', () => {
  vi.setSystemTime(0)
  const trace = new StartTrace()
  expect(trace.line({ sessionId: 's', agent: 'codex', ok: true })).toBe(
    '1970-01-01T00:00:00.000Z start session=s agent=codex ok total=0ms shown=none'
  )
})
