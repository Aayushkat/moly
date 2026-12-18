import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, inject, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { LoopbackServer } from '../../src/main/comms/loopback-server'
import { MolylabMcp } from '../../src/main/comms/molylab-mcp'
import { registerScriptTools } from '../../src/main/comms/script-tools'
import { relayLine } from '../../src/main/outside-apps/bridge'
import { connect } from '../../src/main/outside-apps/connections'
import {
  appRequestVerdict,
  OutsideAppsEndpoint,
  type AppRequest
} from '../../src/main/outside-apps/endpoint'
import { OUTSIDE_APPS_MCP_PATH } from '../../src/shared/outside-apps'
import { tEnglish } from '../../src/renderer/src/strings/english'
import type { AppState } from '../../src/shared/types'

const now = new Date('2026-12-11T10:00:30.000Z')
const linked = connect(
  [],
  { id: 'app', label: 'Claude', spaceId: 'space' },
  new Uint8Array(32).fill(7),
  now
)
const apps = { enabled: true, connections: linked.connections }
const valid: AppRequest = {
  path: OUTSIDE_APPS_MCP_PATH,
  method: 'POST',
  origin: undefined,
  authorization: `Bearer ${linked.token}`
}

describe('appRequestVerdict', () => {
  it('serves a POST with a known token and refuses everything else with a clear message', () => {
    expect(appRequestVerdict(apps, valid)).toEqual({
      kind: 'serve',
      connection: linked.connections[0]
    })
    const refusals: Array<[Partial<AppRequest>, typeof apps, number, string]> = [
      [{ path: `${OUTSIDE_APPS_MCP_PATH}/x` }, apps, 404, tEnglish('comms.notFound')],
      [{ origin: 'https://example.com' }, apps, 403, tEnglish('outsideApps.originRefused')],
      [{ origin: 'null' }, apps, 403, tEnglish('outsideApps.originRefused')],
      [{}, { ...apps, enabled: false }, 503, tEnglish('outsideApps.disabled')],
      [{ authorization: undefined }, apps, 401, tEnglish('outsideApps.unknownToken')],
      [
        { authorization: `Bearer ${'0'.repeat(64)}` },
        apps,
        401,
        tEnglish('outsideApps.unknownToken')
      ],
      [{ authorization: linked.token }, apps, 401, tEnglish('outsideApps.unknownToken')],
      [{ method: 'GET' }, apps, 405, tEnglish('comms.methodNotAllowed')]
    ]
    for (const [change, state, status, text] of refusals)
      expect(appRequestVerdict(state, { ...valid, ...change })).toEqual({
        kind: 'refused',
        status,
        text
      })
  })
})

describe('OutsideAppsEndpoint', () => {
  const cleanup: Array<() => Promise<unknown>> = []
  afterEach(async () => {
    vi.useRealTimers()
    for (const step of cleanup.splice(0).reverse()) await step()
  })

  async function setUp(enabled = true): Promise<{
    state: AppState
    endpoint: OutsideAppsEndpoint
    addressFile: string
    url: string
    failures: unknown[]
  }> {
    const dir = await mkdtemp(join(tmpdir(), 'moly-apps-'))
    cleanup.push(() => rm(dir, { recursive: true, force: true }))
    const state = {
      sessions: [],
      outsideApps: { enabled, connections: linked.connections }
    } as unknown as AppState
    const store = {
      get: () => state,
      update: (recipe: (draft: AppState) => void) => {
        recipe(state)
        return state
      }
    }
    const server = new LoopbackServer()
    await server.start()
    cleanup.push(() => server.stop())
    const mcp = new MolylabMcp({ server, store, sessions: { transcriptSnapshot: () => [] } })
    registerScriptTools(mcp, inject('scriptWorker'))
    mcp.commands.add({
      name: 'whoami',
      shape: {},
      access: 'read',
      forApps: true,
      run: async (ctx) => ctx
    })
    mcp.registerTool('session_only', {}, async () => 'reached', 'Needs a calling session', {
      access: 'read'
    })
    const failures: unknown[] = []
    const addressFile = join(dir, 'outside-apps.json')
    const endpoint = new OutsideAppsEndpoint({
      server,
      store,
      mcp,
      addressFile,
      failed: (error) => failures.push(error)
    })
    return {
      state,
      endpoint,
      addressFile,
      url: `http://127.0.0.1:${server.port}${OUTSIDE_APPS_MCP_PATH}`,
      failures
    }
  }

  async function client(url: string, headers: Record<string, string>): Promise<Client> {
    const app = new Client({ name: 'app', version: '1' })
    await app.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }))
    cleanup.push(() => app.close())
    return app
  }

  it('gives an app with a valid token only the three script tools, scoped to its space', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now })
    const { state, url } = await setUp()
    const app = await client(url, { Authorization: `Bearer ${linked.token}` })
    expect(app.getInstructions()).toBe(tEnglish('outsideApps.instructions'))
    const { tools } = await app.listTools()
    expect(tools.map(({ name }) => name).sort()).toEqual(['moly_read', 'moly_run', 'moly_search'])

    const read = await app.callTool({
      name: 'moly_read',
      arguments: { description: 'who', code: "return await moly.json('whoami', {})" }
    })
    const [text] = read.content as Array<{ text: string }>
    expect(read.isError).toBeUndefined()
    expect(JSON.parse(text.text.split('\n')[0])).toEqual({ appId: 'app', spaceId: 'space' })
    expect(state.outsideApps.connections[0].lastCalledAt).toBe('2026-12-11T10:00:00.000Z')

    const refused = await app.callTool({
      name: 'moly_run',
      arguments: { description: 'try', code: "return await moly.json('session_only', {})" }
    })
    expect(refused.isError).toBe(true)
    expect((refused.content as Array<{ text: string }>)[0].text).toContain(
      tEnglish('comms.script.unavailable', { command: 'session_only' })
    )
    const named = await app.callTool({ name: 'session_only', arguments: {} })
    expect(named.isError).toBe(true)
    expect((named.content as Array<{ text: string }>)[0].text).toBe(
      tEnglish('comms.toolUnavailable')
    )
    const search = await app.callTool({
      name: 'moly_search',
      arguments: { description: 'find', query: 'session' }
    })
    expect((search.content as Array<{ text: string }>)[0].text).not.toContain('session_only')
  })

  it('answers the bridge through the address file it reads', async () => {
    const { endpoint, addressFile } = await setUp()
    await endpoint.reconcile(true)
    const reply = await relayLine(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      { readAddress: () => readFile(addressFile, 'utf8'), token: linked.token, fetch },
      new AbortController().signal
    )
    expect(JSON.parse(reply ?? '').result.tools).toHaveLength(3)
  })

  it('refuses web pages, unknown tokens and calls while apps are off over HTTP', async () => {
    const { state, url } = await setUp()
    const post = (headers: Record<string, string>): Promise<Response> =>
      fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...headers
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      })
    const fromPage = await post({
      Authorization: `Bearer ${linked.token}`,
      Origin: 'https://example.com'
    })
    expect([fromPage.status, await fromPage.text()]).toEqual([
      403,
      tEnglish('outsideApps.originRefused')
    ])
    const unknown = await post({ Authorization: 'Bearer nope' })
    expect([unknown.status, await unknown.text()]).toEqual([
      401,
      tEnglish('outsideApps.unknownToken')
    ])
    state.outsideApps.enabled = false
    const off = await post({ Authorization: `Bearer ${linked.token}` })
    expect([off.status, await off.text()]).toEqual([503, tEnglish('outsideApps.disabled')])
    expect(state.outsideApps.connections[0].lastCalledAt).toBeNull()
  })

  it('keeps the address file only while apps are on and removes it on stop', async () => {
    const { endpoint, addressFile, url, failures } = await setUp(false)
    await writeFile(addressFile, '{"url":"http://127.0.0.1:1/outside-apps/mcp"}')
    await endpoint.reconcile(false)
    await expect(readFile(addressFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })

    await endpoint.reconcile(true)
    expect(JSON.parse(await readFile(addressFile, 'utf8'))).toEqual({ url })
    await endpoint.reconcile(false)
    await expect(readFile(addressFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })

    await endpoint.reconcile(true)
    await endpoint.stop()
    await endpoint.reconcile(true)
    await expect(readFile(addressFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(failures).toEqual([])
  })
})
