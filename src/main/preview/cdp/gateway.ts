import { StringDecoder } from 'node:string_decoder'
import type { WebContents } from 'electron'
import { WebSocket, WebSocketServer } from 'ws'
import { rejectUpgrade, type LoopbackServer } from '../../comms/loopback-server'
import { isRecord } from '../../../shared/record'
import { messageOf } from '../../../shared/errors'
import type { PreviewManager } from '../preview-manager'
import { tEnglish } from '../../../renderer/src/strings/t'
import { attachCdp, type CdpContinuation, type CdpSession } from './cdp-bridge'
import { CdpBusyError } from './debugger-lease'
import { admitPreviewUpgrade } from './loopback-guard'
import type { LeaseGrant, PreviewLeases } from './preview-leases'
import type { PreviewTokens } from './preview-tokens'

const MAX_IN_FLIGHT = 32
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024

export function previewWsEndpoint(port: number, sessionId: string): string {
  return `ws://127.0.0.1:${port}/previews/${encodeURIComponent(sessionId)}/cdp`
}

function truncateUtf8(text: string, maxBytes: number): string {
  return new StringDecoder('utf8').write(Buffer.from(text).subarray(0, maxBytes))
}

function commandId(raw: string): number | null {
  try {
    const command: unknown = JSON.parse(raw)
    return isRecord(command) && typeof command.id === 'number' ? command.id : null
  } catch {
    return null
  }
}

export function installCdpGateway(
  loopback: LoopbackServer,
  port: number,
  deps: {
    previews: Pick<
      PreviewManager,
      'ensure' | 'capture' | 'uiHasFocus' | 'restoreUiFocus' | 'onDownloadBlocked'
    >
    tokens: PreviewTokens
    leases: PreviewLeases
  }
): void {
  const server = new WebSocketServer({
    noServer: true,
    maxPayload: 4 * 1024 * 1024,
    clientTracking: false
  })
  loopback.upgrade('/previews/', (req, socket, head) => {
    const admission = admitPreviewUpgrade(req, port, deps.tokens)
    if ('status' in admission) {
      rejectUpgrade(socket, admission.status)
      return
    }
    const { sessionId, signal } = admission
    let ws: WebSocket | undefined
    let bridge: CdpSession | undefined
    let wc: WebContents | undefined
    let grant: LeaseGrant | undefined
    let continuation: CdpContinuation | undefined
    let parkedWc: WebContents | undefined
    let finished = false
    let inFlight = 0
    const disengage = (): void => {
      const held = { bridge, wc, grant }
      bridge = wc = grant = undefined
      try {
        held.bridge?.detach()
      } finally {
        try {
          if (held.wc && !held.wc.isDestroyed()) held.wc.setBackgroundThrottling(true)
        } finally {
          held.grant?.release()
        }
      }
    }
    // The preview was released or taken over. The driver stays connected and reattaches on its next
    // command, so the page and session ids it holds stay valid.
    const park = (): void => {
      if (bridge) continuation = bridge.park()
      parkedWc = wc ?? parkedWc
      disengage()
    }
    const cleanup = (): void => {
      if (finished) return
      finished = true
      signal.removeEventListener('abort', revoked)
      disengage()
    }
    const close = (code: number, reason: string): void => {
      cleanup()
      if (ws) ws.close(code, truncateUtf8(reason, 100))
      else socket.destroy()
    }
    const revoked = (): void => close(1008, tEnglish('preview.cdp.revoked'))
    signal.addEventListener('abort', revoked, { once: true })
    socket.once('close', cleanup)
    socket.once('error', cleanup)
    type Refusal = { code: number; message: string; fatal?: boolean }
    const acquire = (): Refusal | undefined => {
      try {
        grant = deps.leases.acquire(sessionId, park)
        return undefined
      } catch (error) {
        return { code: 1011, message: messageOf(error) }
      }
    }
    const attach = (client: WebSocket): Refusal | undefined => {
      try {
        wc = deps.previews.ensure(sessionId)
        if (parkedWc && parkedWc !== wc) {
          disengage()
          return { code: 1011, message: tEnglish('preview.cdp.replaced'), fatal: true }
        }
        parkedWc = undefined
        wc.setBackgroundThrottling(false)
        bridge = attachCdp(
          wc,
          (payload) => {
            if (finished || client.readyState !== WebSocket.OPEN) return
            if (client.bufferedAmount > MAX_BUFFERED_BYTES) {
              close(1008, tEnglish('preview.cdp.bufferLimit'))
              return
            }
            client.send(payload)
          },
          (reason) => close(1011, tEnglish('preview.cdp.detached', { reason })),
          {
            capture: (signal) => deps.previews.capture(sessionId, signal),
            uiHasFocus: () => deps.previews.uiHasFocus(),
            restoreUiFocus: () => deps.previews.restoreUiFocus(),
            onDownloadBlocked: (listener) => deps.previews.onDownloadBlocked(sessionId, listener)
          },
          continuation
        )
        return undefined
      } catch (error) {
        disengage()
        return { code: error instanceof CdpBusyError ? 1013 : 1011, message: messageOf(error) }
      }
    }
    let upgradeRefusal = acquire()
    server.handleUpgrade(req, socket, head, (client) => {
      ws = client
      if (finished) {
        close(1008, tEnglish('preview.cdp.revoked'))
        return
      }
      client.once('error', cleanup)
      upgradeRefusal ??= attach(client)
      client.on('message', (raw) => {
        if (finished) return
        const text = raw.toString()
        if (!bridge) {
          const refusal = upgradeRefusal ?? acquire() ?? attach(client)
          if (refusal) {
            client.send(
              JSON.stringify({
                id: commandId(text),
                error: { code: -32000, message: refusal.message }
              })
            )
            if (upgradeRefusal || refusal.fatal) close(refusal.code, refusal.message)
            return
          }
        }
        if (inFlight >= MAX_IN_FLIGHT) {
          close(1008, tEnglish('preview.cdp.commandLimit'))
          return
        }
        inFlight++
        void bridge?.send(text).finally(() => {
          inFlight--
        })
      })
    })
  })
}
