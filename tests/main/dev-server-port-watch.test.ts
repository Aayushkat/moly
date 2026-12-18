import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DevServerWatch,
  nextPortState,
  PROBE_INTERVAL_MS,
  probeHosts,
  watchedServers
} from '../../src/main/dev-server/port-watch'
import { defaultState } from '../../src/main/store'
import type { DevServerAddress } from '../../src/shared/dev-url'
import type { AppState } from '../../src/shared/types'
import { sessionOf, taskOf } from '../fixtures/session'

function stateWith(previews: Record<string, string | null>, archived: string[] = []): AppState {
  const state = defaultState()
  state.tasks = [taskOf('t')]
  state.sessions = Object.entries(previews).map(([id, url]) =>
    sessionOf(id, {
      taskId: 't',
      archivedAt: archived.includes(id) ? '2026-12-01T00:00:00.000Z' : null,
      preview: { url, device: null, open: true, placement: 'panel' }
    })
  )
  return state
}

describe('watchedServers', () => {
  it('groups live sessions by the local address their preview shows', () => {
    const servers = watchedServers(
      stateWith(
        {
          a: 'http://localhost:5173/',
          b: 'http://0.0.0.0:5173/x',
          c: 'http://127.0.0.1:5173/',
          d: 'https://example.com/',
          e: null,
          f: 'http://localhost:4000/'
        },
        ['f']
      )
    )
    expect([...servers].map(([key, server]) => [key, server.sessionIds])).toEqual([
      ['localhost:5173', ['a', 'b']],
      ['127.0.0.1:5173', ['c']]
    ])
  })
})

describe('nextPortState', () => {
  it.each([
    ['unseen', false, 'unseen'],
    ['unseen', true, 'answering'],
    ['answering', false, 'missed'],
    ['missed', true, 'answering'],
    ['missed', false, 'stopped'],
    ['stopped', false, 'stopped'],
    ['stopped', true, 'answering']
  ] as const)('%s + answered %s → %s', (state, answered, next) =>
    expect(nextPortState(state, answered)).toBe(next)
  )
})

describe('DevServerWatch', () => {
  let up: Set<string>
  let stopped: ReturnType<typeof vi.fn<(ids: readonly string[], address: string) => void>>
  let answering: ReturnType<typeof vi.fn<(ids: readonly string[], address: string) => void>>
  let emit: ReturnType<typeof vi.fn<(ports: Record<string, number[]>) => void>>
  let signals: AbortSignal[]
  let watch: DevServerWatch

  beforeEach(() => {
    vi.useFakeTimers()
    up = new Set()
    signals = []
    emit = vi.fn<(ports: Record<string, number[]>) => void>()
    stopped = vi.fn<(ids: readonly string[], address: string) => void>()
    answering = vi.fn<(ids: readonly string[], address: string) => void>()
    watch = new DevServerWatch({
      emit,
      probe: (address: DevServerAddress, signal) => {
        signals.push(signal)
        return Promise.resolve(up.has(`${address.host}:${address.port}`))
      },
      stopped,
      answering
    })
  })

  afterEach(() => {
    watch.dispose()
    vi.useRealTimers()
  })

  const probe = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(PROBE_INTERVAL_MS)
  }

  it('tells the sessions once when a server seen answering misses two probes in a row', async () => {
    watch.reconcile(stateWith({ a: 'http://localhost:5173/', b: 'http://0.0.0.0:5173/' }))
    up.add('localhost:5173')
    await probe()
    up.clear()
    await probe()
    expect(stopped).not.toHaveBeenCalled()
    await probe()
    await probe()
    await probe()
    expect(stopped).toHaveBeenCalledTimes(1)
    expect(stopped).toHaveBeenCalledWith(['a', 'b'], 'localhost:5173')
    expect(answering).not.toHaveBeenCalled()
    up.add('localhost:5173')
    await probe()
    expect(answering).toHaveBeenCalledWith(['a', 'b'], 'localhost:5173')
  })

  it('publishes changed task ports, retains them for one miss, and republishes on load', async () => {
    watch.reconcile(
      stateWith({
        a: 'http://localhost:5173/',
        b: 'http://127.0.0.1:5173/',
        c: 'http://localhost:3000/'
      })
    )
    up.add('localhost:5173').add('127.0.0.1:5173').add('localhost:3000')
    await probe()
    expect(emit).toHaveBeenLastCalledWith({ t: [3000, 5173] })
    emit.mockClear()
    await probe()
    expect(emit).not.toHaveBeenCalled()
    watch.publish()
    expect(emit).toHaveBeenCalledExactlyOnceWith({ t: [3000, 5173] })
    up.clear()
    emit.mockClear()
    await probe()
    expect(emit).not.toHaveBeenCalled()
    await probe()
    expect(emit).toHaveBeenLastCalledWith({})
    up.add('localhost:5173')
    await probe()
    expect(emit).toHaveBeenLastCalledWith({ t: [5173] })
    watch.reconcile(stateWith({ a: null }))
    expect(emit).toHaveBeenLastCalledWith({})
    emit.mockClear()
    watch.dispose()
    watch.publish()
    expect(emit).not.toHaveBeenCalled()
  })

  it('updates the task mapping even when the watched address stays the same', async () => {
    const state = stateWith({ a: 'http://localhost:5173/', b: 'http://localhost:5173/' })
    state.tasks.push(taskOf('other'))
    state.sessions[1].taskId = 'other'
    watch.reconcile(state)
    up.add('localhost:5173')
    await probe()
    expect(emit).toHaveBeenLastCalledWith({ t: [5173], other: [5173] })
    watch.reconcile(stateWith({ a: 'http://localhost:5173/' }))
    expect(emit).toHaveBeenLastCalledWith({ t: [5173] })
  })

  it('takes a rejected probe as a miss and keeps probing', async () => {
    const failing = new DevServerWatch({
      emit,
      probe: () => Promise.reject(new Error('probe broke')),
      stopped,
      answering
    })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    failing.reconcile(stateWith({ a: 'http://localhost:5173/' }))
    await probe()
    await probe()
    expect(logged).toHaveBeenCalledTimes(2)
    failing.dispose()
    logged.mockRestore()
  })

  it('takes one missed probe as a restart', async () => {
    watch.reconcile(stateWith({ a: 'http://localhost:5173/' }))
    up.add('localhost:5173')
    await probe()
    up.clear()
    await probe()
    up.add('localhost:5173')
    await probe()
    up.clear()
    await probe()
    expect(stopped).not.toHaveBeenCalled()
  })

  it('says nothing for a server never seen answering', async () => {
    watch.reconcile(stateWith({ a: 'http://localhost:5173/' }))
    for (let i = 0; i < 4; i++) await probe()
    expect(stopped).not.toHaveBeenCalled()
  })

  it('says nothing when the preview moves away or the session ends', async () => {
    watch.reconcile(stateWith({ a: 'http://localhost:5173/', b: 'http://localhost:3000/' }))
    up.add('localhost:5173').add('localhost:3000')
    await probe()
    watch.reconcile(stateWith({ a: 'http://localhost:5174/', b: 'http://localhost:3000/' }, ['b']))
    up.clear()
    for (let i = 0; i < 3; i++) await probe()
    expect(stopped).not.toHaveBeenCalled()
  })

  it('stops probing when nothing is watched and on dispose', async () => {
    watch.reconcile(stateWith({ a: 'http://localhost:5173/' }))
    expect(vi.getTimerCount()).toBe(1)
    watch.reconcile(stateWith({ a: 'https://example.com/' }))
    expect(vi.getTimerCount()).toBe(0)
    watch.reconcile(stateWith({ a: 'http://localhost:5173/' }))
    vi.advanceTimersByTime(PROBE_INTERVAL_MS)
    watch.dispose()
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    watch.reconcile(stateWith({ a: 'http://localhost:5173/' }))
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('probeHosts', () => {
  it.each([
    ['localhost', ['127.0.0.1', '::1']],
    ['127.0.0.1', ['127.0.0.1']],
    ['[::1]', ['::1']]
  ] as const)('%s → %s', (host, hosts) => expect(probeHosts(host)).toEqual(hosts))
})
