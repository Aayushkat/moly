import { getEventListeners, once } from 'node:events'
import { createConnection } from 'node:net'
import type { NativeImage, WebContents } from 'electron'
import { WebSocket } from 'ws'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { LoopbackServer } from '../../src/main/comms/loopback-server'
import { installCdpGateway, previewWsEndpoint } from '../../src/main/preview/cdp/gateway'
import { PreviewLeases } from '../../src/main/preview/cdp/preview-leases'
import { PreviewTokens } from '../../src/main/preview/cdp/preview-tokens'
import { fakePreviewWebContents, type FakePreviewWebContents } from '../fixtures/fake-preview'
import { PROCESS_STATE_TIMEOUT_MS } from '../fixtures/timeouts.mts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0)) await cleanup()
})
interface GatewayHarness {
  server: LoopbackServer
  port: number
  wc: FakePreviewWebContents
  previews: {
    ensure: Mock<(sessionId: string) => WebContents>
    capture: Mock
    uiHasFocus(): boolean
    restoreUiFocus: Mock
    onDownloadBlocked: Mock
    setDriver: Mock<(taskId: string, driven: boolean) => void>
  }
  tokens: PreviewTokens
  client(token: string, path?: string, headers?: Record<string, string>): WebSocket
  connect(session?: string): Promise<WebSocket>
  command(ws: WebSocket): Promise<unknown>
  whenReleased(): Promise<void>
  leases: PreviewLeases
}

async function setup(): Promise<GatewayHarness> {
  const wc = fakePreviewWebContents()
  const previews = {
    ensure: vi.fn<(sessionId: string) => WebContents>(() => wc as unknown as WebContents),
    capture: vi.fn(),
    uiHasFocus: () => false,
    restoreUiFocus: vi.fn(),
    onDownloadBlocked: vi.fn(() => vi.fn()),
    setDriver: vi.fn<(taskId: string, driven: boolean) => void>()
  }
  const server = new LoopbackServer()
  const { port } = await server.start()
  const tokens = new PreviewTokens()
  const leases = new PreviewLeases({ onChange: (...args) => previews.setDriver(...args) })
  installCdpGateway(server, port, { previews, tokens, leases })
  const clients: WebSocket[] = []
  cleanups.push(async () => {
    for (const client of clients) client.terminate()
    await server.stop()
  })
  function client(
    token: string,
    path = '/previews/one/cdp',
    headers: Record<string, string> = {}
  ): WebSocket {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, {
      headers: { Authorization: `Bearer ${token}`, ...headers }
    })
    clients.push(ws)
    ws.on('error', () => {})
    return ws
  }
  async function connect(session = 'one'): Promise<WebSocket> {
    const ws = client(tokens.issue(session), `/previews/${session}/cdp`)
    await once(ws, 'open')
    return ws
  }
  async function command(ws: WebSocket): Promise<unknown> {
    const reply = once(ws, 'message')
    ws.send(JSON.stringify({ id: 1, method: 'Target.getTargets' }))
    const [raw] = await reply
    return JSON.parse(String(raw))
  }
  function whenReleased(): Promise<void> {
    return new Promise((resolve) => {
      previews.setDriver.mockImplementation((_taskId, holder) => {
        if (!holder) resolve()
      })
    })
  }
  return { server, port, wc, previews, tokens, client, connect, command, whenReleased, leases }
}

describe('CDP gateway', () => {
  it.each(['revoke', 'replace', 'disconnect'])(
    'cleans up a working connection on %s',
    async (action) => {
      const s = await setup()
      const token = s.tokens.issue('one')
      const identity = s.tokens.lookup(token)
      if (!identity) throw new Error('missing identity')
      const ws = s.client(token)
      await once(ws, 'open')
      expect(await s.command(ws)).toHaveProperty('result')
      expect(getEventListeners(identity.signal, 'abort')).toHaveLength(1)
      const released = s.whenReleased()
      const closed = once(ws, 'close')
      if (action === 'revoke') s.tokens.revoke('one')
      else if (action === 'replace') s.tokens.issue('one')
      else ws.close()
      const [code, reason] = await closed
      await released
      if (action !== 'disconnect') {
        expect(code).toBe(1008)
        expect(String(reason)).toBe('Preview access was revoked')
      }
      expect(s.wc.debugger.isAttached()).toBe(false)
      expect(s.previews.setDriver).toHaveBeenLastCalledWith('one', false)
      expect(getEventListeners(identity.signal, 'abort')).toHaveLength(0)
      expect(await s.command(await s.connect())).toHaveProperty('result')
    }
  )
  it('bounds held commands and reuses slots after replies', async () => {
    const s = await setup()
    const ws = await s.connect()
    await s.command(ws)
    const forward = s.wc.debugger.sendCommand.getMockImplementation()
    if (!forward) throw new Error('missing debugger command implementation')
    const calls = s.wc.debugger.sendCommand.mock.calls.length
    const held = Promise.withResolvers<void>()
    s.wc.debugger.sendCommand.mockImplementation(() => {
      if (s.wc.debugger.sendCommand.mock.calls.length === calls + 32) held.resolve()
      return new Promise(() => {})
    })
    const send = (client: WebSocket, id: number): void => {
      client.send(JSON.stringify({ id, method: 'Runtime.evaluate', sessionId: 'moly-page' }))
    }
    for (let id = 0; id < 32; id++) send(ws, id)
    await held.promise
    const closed = once(ws, 'close')
    const released = s.whenReleased()
    send(ws, 32)
    const [code, reason] = await closed
    await released
    expect(code).toBe(1008)
    expect(String(reason)).toBe('Too many preview commands are pending')
    expect(s.wc.debugger.isAttached()).toBe(false)
    expect(s.wc.debugger.sendCommand).toHaveBeenCalledTimes(calls + 32)
    s.wc.debugger.sendCommand.mockImplementation(forward)
    const next = await s.connect()
    for (let id = 0; id < 64; id++) {
      const reply = once(next, 'message')
      send(next, id)
      expect(JSON.parse(String((await reply)[0]))).toMatchObject({ id, result: {} })
    }
    expect(next.readyState).toBe(WebSocket.OPEN)
  })
  it('closes a client whose outgoing backlog passes the limit', async () => {
    const s = await setup()
    const ws = await s.connect()
    await s.command(ws)
    const closed = once(ws, 'close')
    const released = s.whenReleased()
    for (let i = 0; i < 32; i++)
      s.wc.debugger.emit('message', {}, 'Runtime.consoleAPICalled', {
        text: 'x'.repeat(1024 * 1024)
      })
    const [code, reason] = await closed
    await released
    expect(code).toBe(1008)
    expect(String(reason)).toBe('Preview connection is not receiving data fast enough')
    expect(s.wc.debugger.isAttached()).toBe(false)
  })
  it('delivers a single large screenshot to a draining client', async () => {
    const s = await setup()
    const ws = await s.connect()
    await s.command(ws)
    s.previews.capture.mockResolvedValue({
      toPNG: () => Buffer.alloc(6 * 1024 * 1024)
    } as NativeImage)
    const reply = once(ws, 'message')
    ws.send(JSON.stringify({ id: 2, method: 'Page.captureScreenshot', sessionId: 'moly-page' }))
    expect(JSON.parse(String((await reply)[0]))).toMatchObject({
      id: 2,
      result: { data: expect.any(String) }
    })
    expect(await s.command(ws)).toHaveProperty('result')
  })
  it('rejects Origin, wrong Host, missing/wrong/reissued/revoked/foreign tokens and unknown paths', async () => {
    const s = await setup()
    const old = s.tokens.issue('one')
    const valid = s.tokens.issue('one')
    expect(valid).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(valid, 'base64url')).toHaveLength(32)
    const revoked = s.tokens.issue('revoked')
    s.tokens.revoke('revoked')
    const foreign = s.tokens.issue('space-b-session')
    const sibling = s.tokens.issue('two')
    const cases: [string, string, Record<string, string>, number][] = [
      [valid, '/previews/one/cdp', { Origin: '' }, 403],
      [valid, '/previews/one/cdp', { Host: `evil.test:${s.port}` }, 403],
      [valid, '/previews/one/cdp', { Host: `127.0.0.1:${s.port + 1}` }, 403],
      ['', '/previews/one/cdp', { Authorization: '' }, 403],
      ['wrong', '/previews/one/cdp', {}, 403],
      [old, '/previews/one/cdp', {}, 403],
      [revoked, '/previews/one/cdp', {}, 403],
      [foreign, '/previews/one/cdp', {}, 403],
      [sibling, '/previews/one/cdp', {}, 403],
      [valid, '/previews/two/cdp', {}, 403],
      [valid, '/previews/one/unknown', {}, 404],
      [valid, '/previews/%/cdp', {}, 404],
      [valid, '/previews/one/cdp?token=x', {}, 404],
      [valid, '/unknown', {}, 404]
    ]
    for (const [token, path, headers, status] of cases) {
      const ws = s.client(token, path, headers)
      const [, response] = await once(ws, 'unexpected-response')
      expect(response.statusCode).toBe(status)
      response.resume()
    }
    expect(s.previews.ensure).not.toHaveBeenCalled()
  })
  it('admits localhost and returns exactly the preview target; release restores throttling', async () => {
    const s = await setup()
    expect(previewWsEndpoint(s.port, 'one')).toBe(`ws://127.0.0.1:${s.port}/previews/one/cdp`)
    const ws = s.client(s.tokens.issue('one'), '/previews/one/cdp', {
      Host: `localhost:${s.port}`
    })
    await once(ws, 'open')
    expect(s.wc.setBackgroundThrottling).toHaveBeenLastCalledWith(false)
    expect(await s.command(ws)).toMatchObject({
      result: { targetInfos: [{ targetId: 'page' }] }
    })
    const released = s.whenReleased()
    ws.close()
    await released
    expect(s.wc.setBackgroundThrottling).toHaveBeenLastCalledWith(true)
    expect(s.previews.setDriver).toHaveBeenLastCalledWith('one', false)
  })
  it('lets sibling agents drive distinct pages concurrently without waiting', async () => {
    const s = await setup()
    const other = fakePreviewWebContents()
    s.previews.ensure.mockImplementation(
      (id) => (id === 'two' ? other : s.wc) as unknown as WebContents
    )
    const first = await s.connect()
    const second = await s.connect('two')
    expect(await s.command(first)).toHaveProperty('result')
    expect(await s.command(second)).toHaveProperty('result')
    expect(s.previews.ensure).toHaveBeenCalledWith('one')
    expect(s.previews.ensure).toHaveBeenCalledWith('two')
    expect(s.wc.debugger.isAttached()).toBe(true)
    expect(other.debugger.isAttached()).toBe(true)
    s.leases.releaseSession('one')
    expect(other.debugger.isAttached()).toBe(true)
    expect(await s.command(second)).toHaveProperty('result')
  })
  it('keeps the driver connected when its turn ends and serves its next command', async () => {
    const s = await setup()
    const first = await s.connect()
    await s.command(first)
    s.leases.releaseSession('one')
    expect(first.readyState).toBe(WebSocket.OPEN)
    expect(s.wc.debugger.isAttached()).toBe(false)
    expect(s.wc.setBackgroundThrottling).toHaveBeenLastCalledWith(true)
    expect(s.previews.setDriver).toHaveBeenLastCalledWith('one', false)
    expect(await s.command(first)).toHaveProperty('result')
    expect(s.wc.debugger.isAttached()).toBe(true)
    expect(s.previews.setDriver).toHaveBeenLastCalledWith('one', true)
  })
  it('restores the driver sessions and enabled domains after a turn-end release', async () => {
    const s = await setup()
    const ws = await s.connect()
    const events: Record<string, unknown>[] = []
    ws.on('message', (raw) => events.push(JSON.parse(String(raw))))
    const call = async (message: Record<string, unknown>): Promise<void> => {
      const reply = once(ws, 'message')
      ws.send(JSON.stringify(message))
      await reply
    }
    await call({ id: 1, method: 'Target.setAutoAttach', params: { autoAttach: true } })
    await call({
      id: 2,
      method: 'Target.setAutoAttach',
      params: { autoAttach: true },
      sessionId: 'moly-tab'
    })
    await call({ id: 3, method: 'Page.enable', sessionId: 'moly-page' })
    s.leases.releaseSession('one')
    s.wc.debugger.sendCommand.mockClear()
    events.length = 0
    await call({ id: 4, method: 'Target.setAutoAttach', params: { autoAttach: true } })
    await vi.waitFor(
      () =>
        expect(s.wc.debugger.sendCommand.mock.calls.map(([method]) => method)).toContain(
          'Page.enable'
        ),
      { timeout: PROCESS_STATE_TIMEOUT_MS }
    )
    expect(events.filter((event) => event.method === 'Target.attachedToTarget')).toHaveLength(0)
  })
  it('answers a command still running when the preview is parked', async () => {
    const s = await setup()
    const ws = await s.connect()
    await s.command(ws)
    s.wc.debugger.sendCommand.mockImplementation(() => new Promise(() => {}))
    const reply = once(ws, 'message')
    ws.send(JSON.stringify({ id: 7, method: 'Runtime.evaluate', sessionId: 'moly-page' }))
    await vi.waitFor(() =>
      expect(s.wc.debugger.sendCommand).toHaveBeenCalledWith('Runtime.evaluate', {}, undefined)
    )
    s.leases.releaseSession('one')
    const [raw] = await reply
    expect(JSON.parse(String(raw))).toMatchObject({
      id: 7,
      error: { message: 'Preview was released before the command finished' }
    })
  })
  it('closes a parked driver 1011 when the preview page was replaced meanwhile', async () => {
    const s = await setup()
    const ws = await s.connect()
    await s.command(ws)
    s.leases.releaseSession('one')
    s.previews.ensure.mockReturnValue(fakePreviewWebContents() as unknown as WebContents)
    const closed = once(ws, 'close')
    ws.send(JSON.stringify({ id: 2, method: 'Target.getTargets' }))
    expect((await closed)[0]).toBe(1011)
  })
  it('closes 1011 on debugger detach and grants the next client', async () => {
    const s = await setup()
    const ws = await s.connect()
    await s.command(ws)
    const closed = once(ws, 'close')
    s.wc.debugger.emit('detach', {}, 'target_closed')
    const [code, reason] = await closed
    expect(code).toBe(1011)
    expect(String(reason)).toBe('debugger detached: target_closed')
    const next = await s.connect('two')
    expect(await s.command(next)).toHaveProperty('result')
    const nextClosed = once(next, 'close')
    s.wc.debugger.emit('detach', {}, '界'.repeat(100))
    const [nextCode, nextReason] = await nextClosed
    expect(nextCode).toBe(1011)
    expect(String(nextReason).startsWith('debugger detached: ')).toBe(true)
    expect(Buffer.byteLength(String(nextReason))).toBeLessThanOrEqual(100)
    expect(String(nextReason)).not.toContain('\uFFFD')
  })
  it('stops with an open client and releases its debugger', async () => {
    const s = await setup()
    const ws = await s.connect()
    await s.command(ws)
    const closed = once(ws, 'close')
    await s.server.stop()
    await closed
    expect(s.previews.setDriver).toHaveBeenLastCalledWith('one', false)
    expect(s.wc.debugger.listenerCount('detach')).toBe(0)
  })
  it('releases the grant when the handshake fails', async () => {
    const s = await setup()
    const released = s.whenReleased()
    const socket = createConnection({ host: '127.0.0.1', port: s.port })
    cleanups.push(async () => {
      socket.destroy()
    })
    await once(socket, 'connect')
    const response = once(socket, 'data')
    socket.write(
      [
        'GET /previews/one/cdp HTTP/1.1',
        `Host: 127.0.0.1:${s.port}`,
        `Authorization: Bearer ${s.tokens.issue('one')}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Version: 13',
        '',
        ''
      ].join('\r\n')
    )
    expect(String((await response)[0])).toContain('HTTP/1.1 400')
    await released
    expect(await s.command(await s.connect('two'))).toHaveProperty('result')
  })
  it('releases the grant on attach failure and allows retry', async () => {
    const s = await setup()
    s.wc.debugger.attach.mockImplementationOnce(() => {
      throw new Error('failure')
    })
    const ws = await s.connect()
    const closed = once(ws, 'close')
    expect(await s.command(ws)).toMatchObject({
      id: 1,
      error: { message: 'DevTools is open on this preview; close it so agents can use the preview' }
    })
    expect((await closed)[0]).toBe(1011)
    expect(s.wc.setBackgroundThrottling).toHaveBeenLastCalledWith(true)
    expect(await s.command(await s.connect('two'))).toHaveProperty('result')
  })
})
