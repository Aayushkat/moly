import { tEnglish } from '../../renderer/src/strings/english'
import { OUTSIDE_APPS_MCP_PATH } from '../../shared/outside-apps'

export const BRIDGE_TIMEOUT_MS = 30_000

export interface BridgeRelay {
  readAddress: () => Promise<string>
  token: string
  fetch: typeof globalThis.fetch
}

function endpoint(text: string): string {
  const address: unknown = JSON.parse(text)
  if (typeof address !== 'object' || address === null || !('url' in address)) throw new Error()
  if (typeof address.url !== 'string') throw new Error()
  const url = new URL(address.url)
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    !url.port ||
    url.pathname !== OUTSIDE_APPS_MCP_PATH ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error()
  return url.href
}

export async function relayLine(
  line: string,
  relay: BridgeRelay,
  signal: AbortSignal
): Promise<string | undefined> {
  let request: unknown
  try {
    request = JSON.parse(line)
  } catch {
    return JSON.stringify({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: tEnglish('outsideApps.bridgeParseError') }
    })
  }
  if (
    typeof request !== 'object' ||
    request === null ||
    !('jsonrpc' in request) ||
    request.jsonrpc !== '2.0' ||
    !('method' in request) ||
    typeof request.method !== 'string' ||
    ('id' in request &&
      typeof request.id !== 'string' &&
      typeof request.id !== 'number' &&
      request.id !== null)
  ) {
    return JSON.stringify({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: tEnglish('outsideApps.bridgeInvalidRequest') }
    })
  }
  const id = 'id' in request ? request.id : undefined
  let message = tEnglish('outsideApps.bridgeOpenMoly')
  try {
    const url = endpoint(await relay.readAddress())
    const response = await relay.fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${relay.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream'
      },
      body: line,
      redirect: 'error',
      signal
    })
    if (response.status === 401 || response.status === 403)
      message = tEnglish('outsideApps.bridgeReconnect')
    if (!response.ok || id === undefined) {
      await response.body?.cancel()
      if (!response.ok) throw new Error()
      return undefined
    }
    const reply: unknown = await response.json()
    if (
      typeof reply !== 'object' ||
      reply === null ||
      !('jsonrpc' in reply) ||
      reply.jsonrpc !== '2.0' ||
      !('id' in reply) ||
      reply.id !== id ||
      (!('result' in reply) && !('error' in reply))
    )
      throw new Error()
    return JSON.stringify(reply)
  } catch {
    if (id === undefined) return undefined
    if (signal.aborted && signal.reason?.name === 'TimeoutError')
      message = tEnglish('outsideApps.bridgeTimeout')
    return JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message } })
  }
}
