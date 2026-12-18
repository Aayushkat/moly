import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { BRIDGE_TIMEOUT_MS, relayLine, type BridgeRelay } from '../../src/main/outside-apps/bridge'
import { tEnglish } from '../../src/renderer/src/strings/english'

const request = JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'tools/call' })
const reply = { jsonrpc: '2.0', id: 0, result: { content: [] } }
function setup(): BridgeRelay {
  return {
    readAddress: vi.fn().mockResolvedValue('{"url":"http://127.0.0.1:1234/outside-apps/mcp"}'),
    token: 'test-token',
    fetch: vi.fn<typeof fetch>().mockResolvedValue(Response.json(reply))
  }
}
const signal = new AbortController().signal

it('relays each message with authentication and rereads the address after a restart', async () => {
  const relay = setup()
  expect(await relayLine(request, relay, signal)).toBe(JSON.stringify(reply))
  vi.mocked(relay.readAddress).mockResolvedValue('{"url":"http://127.0.0.1:4321/outside-apps/mcp"}')
  vi.mocked(relay.fetch).mockResolvedValue(Response.json(reply))
  await relayLine(request, relay, signal)
  expect(relay.fetch).toHaveBeenLastCalledWith('http://127.0.0.1:4321/outside-apps/mcp', {
    method: 'POST',
    body: request,
    redirect: 'error',
    signal,
    headers: {
      Authorization: 'Bearer test-token',
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream'
    }
  })
})

it.each([202, 401, 500])('never replies to notifications (HTTP %s)', async (status) => {
  const relay = setup()
  vi.mocked(relay.fetch).mockResolvedValue(new Response(null, { status }))
  expect(
    await relayLine('{"jsonrpc":"2.0","method":"notifications/initialized"}', relay, signal)
  ).toBeUndefined()
  expect(relay.fetch).toHaveBeenCalledOnce()
})

it.each(['missing', 'refused', 'bad response'])(
  'tells the app to open Moly when %s',
  async (failure) => {
    const relay = setup()
    if (failure === 'missing')
      vi.mocked(relay.readAddress).mockRejectedValue(new Error('private path'))
    if (failure === 'refused') vi.mocked(relay.fetch).mockRejectedValue(new Error('test-token'))
    if (failure === 'bad response')
      vi.mocked(relay.fetch).mockResolvedValue(Response.json({ bad: true }))
    expect(JSON.parse((await relayLine(request, relay, signal)) ?? '')).toEqual({
      jsonrpc: '2.0',
      id: 0,
      error: { code: -32000, message: tEnglish('outsideApps.bridgeOpenMoly') }
    })
  }
)

it.each([
  'https://127.0.0.1:1234/outside-apps/mcp',
  'http://example.com/outside-apps/mcp',
  'http://127.0.0.1:1234/other',
  'http://user:secret@127.0.0.1:1234/outside-apps/mcp'
])('does not send credentials to %s', async (url) => {
  const relay = setup()
  vi.mocked(relay.readAddress).mockResolvedValue(JSON.stringify({ url }))
  await relayLine(request, relay, signal)
  expect(relay.fetch).not.toHaveBeenCalled()
})

it.each([401, 403])('asks for a new connection after HTTP %s', async (status) => {
  const relay = setup()
  vi.mocked(relay.fetch).mockResolvedValue(new Response(null, { status }))
  expect(await relayLine(request, relay, signal)).toContain(tEnglish('outsideApps.bridgeReconnect'))
})

it('keeps the timeout longer than the sandbox and below the app deadline', async () => {
  expect(BRIDGE_TIMEOUT_MS).toBeGreaterThan(25_000)
  expect(BRIDGE_TIMEOUT_MS).toBeLessThan(50_000)
  const relay = setup()
  const timedOut = AbortSignal.abort(new DOMException('', 'TimeoutError'))
  vi.mocked(relay.fetch).mockImplementation(async (_url, init) => {
    init?.signal?.throwIfAborted()
    return Response.json(reply)
  })
  expect(await relayLine(request, relay, timedOut)).toContain(tEnglish('outsideApps.bridgeTimeout'))
})

it.each([
  ['{', -32700],
  ['[]', -32600],
  ['{"jsonrpc":"2.0","method":"x","id":{}}', -32600]
])('handles invalid input %s', async (line, code) => {
  const relay = setup()
  expect(JSON.parse((await relayLine(line, relay, signal)) ?? '').error.code).toBe(code)
  expect(relay.fetch).not.toHaveBeenCalled()
})

let dir: string
let launcher: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'moly-bridge-'))
  launcher = join(dir, 'bridge.cjs')
  await build({
    entryPoints: ['src/main/outside-apps/bridge-main.ts'],
    outfile: launcher,
    bundle: true,
    platform: 'node',
    format: 'cjs'
  })
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

it('bundles without Electron imports and exits on stdin close', async () => {
  const child = spawn(process.execPath, [launcher], {
    env: {
      ...process.env,
      MOLY_OUTSIDE_APPS_TOKEN: 'test-token',
      MOLY_OUTSIDE_APPS_ADDRESS_FILE: join(dir, 'missing.json')
    },
    stdio: 'pipe'
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => {
    stdout += String(chunk)
  })
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk)
  })
  const closed = once(child, 'close')
  try {
    const answered = once(child.stdout, 'data')
    child.stdin.write(`${request}\n`)
    await answered
    child.stdin.end()
    expect((await closed)[0]).toBe(0)
    expect(JSON.parse(stdout).error.message).toBe(tEnglish('outsideApps.bridgeOpenMoly'))
    expect(stderr).toBe('')
  } finally {
    child.kill()
  }
})

it('reports missing configuration only on stderr', async () => {
  await expect(
    promisify(execFile)(process.execPath, [launcher], {
      env: { ...process.env, MOLY_OUTSIDE_APPS_TOKEN: '', MOLY_OUTSIDE_APPS_ADDRESS_FILE: '' }
    })
  ).rejects.toMatchObject({
    code: 2,
    stdout: '',
    stderr: `${tEnglish('outsideApps.bridgeConfiguration')}\n`
  })
})
