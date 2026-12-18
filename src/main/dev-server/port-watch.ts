import { connect } from 'node:net'
import { devServerAddress, type DevServerAddress } from '../../shared/dev-url'
import { previewSessionIds } from '../../shared/session-preview'
import type { AppState } from '../../shared/types'

export const PROBE_INTERVAL_MS = 5_000
export const PROBE_TIMEOUT_MS = 1_000

export type PortState = 'unseen' | 'answering' | 'missed' | 'stopped'

export interface WatchedServer {
  address: DevServerAddress
  sessionIds: string[]
  taskIds: string[]
}

export type Probe = (address: DevServerAddress, signal: AbortSignal) => Promise<boolean>

export function watchedServers(state: AppState): Map<string, WatchedServer> {
  const live = previewSessionIds(state)
  const servers = new Map<string, WatchedServer>()
  for (const session of state.sessions) {
    const url = session.preview?.url
    if (!url || !live.has(session.id)) continue
    const address = devServerAddress(url)
    if (!address) continue
    const key = `${address.host}:${address.port}`
    const server = servers.get(key) ?? { address, sessionIds: [], taskIds: [] }
    server.sessionIds.push(session.id)
    if (session.taskId && !server.taskIds.includes(session.taskId))
      server.taskIds.push(session.taskId)
    servers.set(key, server)
  }
  return servers
}

// A server restarting under hot reload misses one probe; only a second miss in a row is a stop.
export function nextPortState(state: PortState, answered: boolean): PortState {
  if (answered) return 'answering'
  if (state === 'answering') return 'missed'
  if (state === 'missed') return 'stopped'
  return state
}

export class DevServerWatch {
  private servers = new Map<string, WatchedServer>()
  private readonly states = new Map<string, PortState>()
  private readonly probes = new Map<string, AbortController>()
  private timer: ReturnType<typeof setInterval> | null = null
  private disposed = false
  private ports: Record<string, number[]> = {}

  constructor(
    private readonly deps: {
      emit: (ports: Record<string, number[]>) => void
      probe: Probe
      stopped: (sessionIds: readonly string[], address: string) => void
      answering: (sessionIds: readonly string[], address: string) => void
    }
  ) {}

  reconcile(state: AppState): void {
    if (this.disposed) return
    this.servers = watchedServers(state)
    for (const [key, probe] of this.probes)
      if (!this.servers.has(key)) {
        probe.abort()
        this.probes.delete(key)
      }
    for (const key of this.states.keys()) if (!this.servers.has(key)) this.states.delete(key)
    this.refreshPorts()
    if (this.servers.size === 0) this.stopTimer()
    else this.timer ??= setInterval(() => this.tick(), PROBE_INTERVAL_MS)
  }

  publish(): void {
    if (!this.disposed) this.deps.emit(this.ports)
  }

  private refreshPorts(): void {
    const ports = new Map<string, Set<number>>()
    for (const [key, server] of this.servers) {
      const state = this.states.get(key)
      if (state !== 'answering' && state !== 'missed') continue
      for (const id of server.taskIds) {
        const taskPorts = ports.get(id) ?? new Set<number>()
        taskPorts.add(server.address.port)
        ports.set(id, taskPorts)
      }
    }
    const next = Object.fromEntries(
      [...ports]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([id, values]) => [id, [...values].sort((a, b) => a - b)])
    )
    if (JSON.stringify(next) === JSON.stringify(this.ports)) return
    this.ports = next
    this.publish()
  }

  dispose(): void {
    this.disposed = true
    this.stopTimer()
    for (const probe of this.probes.values()) probe.abort()
    this.probes.clear()
  }

  private tick(): void {
    for (const [key, server] of this.servers) {
      if (this.probes.has(key)) continue
      const probe = new AbortController()
      this.probes.set(key, probe)
      void this.deps
        .probe(server.address, probe.signal)
        .catch((error: unknown) => {
          console.error('Probing a dev server failed', error)
          return false
        })
        .then((answered) => {
          if (this.probes.get(key) !== probe) return
          this.probes.delete(key)
          const sessionIds = this.servers.get(key)?.sessionIds ?? []
          const before = this.states.get(key) ?? 'unseen'
          const after = nextPortState(before, answered)
          this.states.set(key, after)
          this.refreshPorts()
          if (after === 'stopped' && before !== 'stopped') this.deps.stopped(sessionIds, key)
          if (after === 'answering' && before === 'stopped') this.deps.answering(sessionIds, key)
        })
    }
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}

// The preview reaches localhost over whichever loopback family the server listens on.
export function probeHosts(host: DevServerAddress['host']): string[] {
  if (host === 'localhost') return ['127.0.0.1', '::1']
  return [host === '[::1]' ? '::1' : host]
}

export function tcpProbe({ host, port }: DevServerAddress, signal: AbortSignal): Promise<boolean> {
  return Promise.all(probeHosts(host).map((loopback) => connects(loopback, port, signal))).then(
    (results) => results.includes(true)
  )
}

function connects(host: string, port: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false)
      return
    }
    const socket = connect({ host, port, timeout: PROBE_TIMEOUT_MS })
    const finish = (answered: boolean): void => {
      socket.destroy()
      signal.removeEventListener('abort', fail)
      resolve(answered)
    }
    const fail = (): void => finish(false)
    socket.once('connect', () => finish(true))
    socket.once('timeout', fail)
    socket.once('error', fail)
    signal.addEventListener('abort', fail, { once: true })
  })
}
