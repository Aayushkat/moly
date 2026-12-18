import { rm } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tEnglish } from '../../renderer/src/strings/english'
import { OUTSIDE_APPS_MCP_PATH } from '../../shared/outside-apps'
import type { AppState, OutsideAppConnection } from '../../shared/types'
import { writeAtomically } from '../atomic-write'
import type { LoopbackServer } from '../comms/loopback-server'
import type { MolylabMcp } from '../comms/molylab-mcp'
import type { StateStore } from '../store'
import { findConnectionByToken, noteCall } from './connections'

export interface AppRequest {
  path: string
  method: string | undefined
  origin: string | undefined
  authorization: string | undefined
}

export type AppRequestVerdict =
  | { kind: 'refused'; status: 401 | 403 | 404 | 405 | 503; text: string }
  | { kind: 'serve'; connection: OutsideAppConnection }

// A browser adds Origin to every cross-site request, so refusing it keeps web pages out; the bridge
// never sends one. A switched-off endpoint answers 503, which the bridge reports as "open Moly and
// enable apps", unlike 401 and 403, which it reports as "reconnect".
export function appRequestVerdict(
  apps: AppState['outsideApps'],
  request: AppRequest
): AppRequestVerdict {
  if (request.path !== OUTSIDE_APPS_MCP_PATH)
    return { kind: 'refused', status: 404, text: tEnglish('comms.notFound') }
  if (request.origin !== undefined)
    return { kind: 'refused', status: 403, text: tEnglish('outsideApps.originRefused') }
  if (!apps.enabled) return { kind: 'refused', status: 503, text: tEnglish('outsideApps.disabled') }
  const token = /^Bearer (\S+)$/.exec(request.authorization ?? '')?.[1]
  const connection =
    token === undefined ? undefined : findConnectionByToken(apps.connections, token)
  if (!connection)
    return { kind: 'refused', status: 401, text: tEnglish('outsideApps.unknownToken') }
  if (request.method !== 'POST')
    return { kind: 'refused', status: 405, text: tEnglish('comms.methodNotAllowed') }
  return { kind: 'serve', connection }
}

export class OutsideAppsEndpoint {
  private wanted: boolean | undefined
  private stopped = false
  private work: Promise<void> = Promise.resolve()

  constructor(
    private readonly d: {
      server: Pick<LoopbackServer, 'port' | 'route'>
      store: Pick<StateStore, 'get' | 'update'>
      mcp: Pick<MolylabMcp, 'serveApp'>
      addressFile: string
      failed: (error: unknown) => void
    }
  ) {
    d.server.route(OUTSIDE_APPS_MCP_PATH, (req, res) => this.handle(req, res))
  }

  // Writes the address file while apps are allowed and removes it otherwise. The first call also
  // replaces or removes a file left behind by a crash.
  reconcile(enabled: boolean): Promise<void> {
    if (this.stopped || enabled === this.wanted) return this.work
    this.wanted = enabled
    return this.queue(() => this.apply(enabled))
  }

  stop(): Promise<void> {
    this.stopped = true
    this.wanted = false
    return this.queue(() => this.apply(false))
  }

  private queue(step: () => Promise<void>): Promise<void> {
    this.work = this.work.then(step)
    return this.work
  }

  private async apply(enabled: boolean): Promise<void> {
    try {
      if (enabled)
        await writeAtomically(
          this.d.addressFile,
          JSON.stringify({ url: `http://127.0.0.1:${this.d.server.port}${OUTSIDE_APPS_MCP_PATH}` })
        )
      else await rm(this.d.addressFile, { force: true })
    } catch (error) {
      this.wanted = undefined
      this.d.failed(error)
    }
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const apps = this.d.store.get().outsideApps
    const verdict = appRequestVerdict(apps, {
      path: (req.url ?? '').split('?')[0],
      method: req.method,
      origin: req.headers.origin,
      authorization: req.headers.authorization
    })
    if (verdict.kind === 'refused') {
      res
        .writeHead(verdict.status, verdict.status === 405 ? { Allow: 'POST' } : {})
        .end(verdict.text)
      return
    }
    const { id, spaceId } = verdict.connection
    const now = new Date()
    if (noteCall(apps.connections, id, now) !== apps.connections)
      this.d.store.update((state) => {
        state.outsideApps.connections = noteCall(state.outsideApps.connections, id, now)
      })
    this.d.mcp.serveApp(req, res, { appId: id, spaceId }).catch((error: unknown) => {
      console.error('Serving an app MCP request failed', error)
      if (!res.headersSent) res.writeHead(500).end(tEnglish('comms.requestFailed'))
      else res.end()
    })
  }
}
