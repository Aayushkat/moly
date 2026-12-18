import type { IncomingMessage } from 'node:http'
import { isLoopbackHost } from '../../comms/loopback-server'
import type { PreviewTokens } from './preview-tokens'

export const PREVIEW_CDP_PATH = /^\/previews\/([^/]+)\/cdp$/

export function admitPreviewUpgrade(
  req: IncomingMessage,
  port: number,
  tokens: PreviewTokens
): { sessionId: string; signal: AbortSignal } | { status: 403 | 404 } {
  if (req.headers.origin !== undefined || !isLoopbackHost(req.headers.host, port))
    return { status: 403 }
  const match = PREVIEW_CDP_PATH.exec(req.url ?? '')
  if (!match) return { status: 404 }
  let sessionId: string
  try {
    sessionId = decodeURIComponent(match[1])
  } catch {
    return { status: 404 }
  }
  const bearer = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')
  const identity = bearer ? tokens.lookup(bearer[1]) : null
  if (!identity || identity.sessionId !== sessionId) return { status: 403 }
  return identity
}
