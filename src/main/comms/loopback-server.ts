import { once } from 'node:events'
import { createServer, STATUS_CODES, type IncomingMessage, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { t } from '../../renderer/src/strings/t'

type UpgradeHandler = (req: IncomingMessage, socket: Duplex, head: Buffer) => void

type Handler = (req: IncomingMessage, res: ServerResponse) => void

export function isLoopbackHost(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`
}

export function rejectUpgrade(socket: Duplex, status: 403 | 404): void {
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    () => socket.destroy()
  )
}

export class LoopbackServer {
  private readonly upgrades = new Map<string, UpgradeHandler>()
  private readonly sockets = new Set<Duplex>()
  private readonly routes = new Map<string, Handler>()
  private readonly server = createServer((req, res) => {
    if (!isLoopbackHost(req.headers.host, this.port)) {
      res.writeHead(403).end(t('comms.forbidden'))
      return
    }
    const path = (req.url ?? '').split('?')[0]
    const route = [...this.routes].find(([prefix]) => path.startsWith(prefix))
    if (!route) {
      res.writeHead(404).end(t('comms.notFound'))
      return
    }
    route[1](req, res)
  })

  constructor() {
    this.server.on('upgrade', (req, socket, head) => {
      this.sockets.add(socket)
      socket.once('close', () => this.sockets.delete(socket))
      socket.on('error', () => socket.destroy())
      const validHost = isLoopbackHost(req.headers.host, this.port)
      const route = [...this.upgrades].find(([prefix]) => (req.url ?? '').startsWith(prefix))
      if (!validHost || !route) {
        rejectUpgrade(socket, validHost ? 404 : 403)
        return
      }
      route[1](req, socket, head)
    })
  }

  upgrade(prefix: string, handler: UpgradeHandler): void {
    this.upgrades.set(prefix, handler)
  }

  get port(): number {
    const address = this.server.address()
    if (!address || typeof address === 'string') throw new Error(t('comms.notStarted'))
    return address.port
  }

  async start(): Promise<{ port: number }> {
    this.server.listen(0, '127.0.0.1')
    await once(this.server, 'listening').catch((cause: unknown): never => {
      throw new Error(t('comms.startFailed'), { cause })
    })
    return { port: this.port }
  }

  route(prefix: string, handler: Handler): void {
    this.routes.set(prefix, handler)
  }

  async stop(): Promise<void> {
    if (!this.server.listening) return
    await new Promise<void>((resolve, reject) => {
      this.server.close((error) =>
        error ? reject(new Error(t('comms.stopFailed'), { cause: error })) : resolve()
      )
      this.server.closeAllConnections()
      for (const socket of this.sockets) socket.destroy()
    })
  }
}
