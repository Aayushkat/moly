import { expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { MolylabMcp } from '../../src/main/comms/molylab-mcp'
import { allowedHiggsfieldTool } from '../../src/shared/higgsfield'
import { defaultState } from '../../src/main/store'
import { z } from 'zod'
import { t } from '../../src/renderer/src/strings/t'

it('forwards remote schemas and results unchanged, scopes tools, and removes them on disconnect', async () => {
  const mcp = new MolylabMcp({
    server: { port: 1234, route: () => {} },
    store: { get: defaultState },
    sessions: { transcriptSnapshot: () => [] }
  })
  let connected = true
  const tool = {
    name: 'generate_image',
    description: 'fixture',
    inputSchema: {
      type: 'object' as const,
      properties: { prompt: { type: 'string', minLength: 2 } },
      required: ['prompt'],
      additionalProperties: false
    }
  }
  const result = {
    content: [{ type: 'image' as const, data: 'AA==', mimeType: 'image/png' }],
    structuredContent: { id: 'generation' },
    _meta: { progress: 'done' }
  }
  const call = vi.fn(async () => {
    if (!connected) throw new Error(t('higgsfield.notConnected'))
    return result
  })
  mcp.registerRemoteTools({
    accepts: allowedHiggsfieldTool,
    list: async (ctx) => (ctx.spaceId === 'space' && connected ? [tool] : []),
    call
  })
  mcp.registerTool('local', { count: z.number().default(3) }, async (_ctx, input) => input)
  const server = mcp.createServer({
    callerSessionId: 'session',
    spaceId: 'space',
    linear: false,
    jira: false
  })
  const client = new Client({ name: 'fixture', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  try {
    expect((await client.listTools()).tools.find(({ name }) => name === tool.name)).toEqual(tool)
    expect(await client.callTool({ name: tool.name, arguments: { prompt: 'hello' } })).toEqual(
      result
    )
    expect(call).toHaveBeenCalledWith(
      expect.objectContaining({ spaceId: 'space' }),
      tool.name,
      { prompt: 'hello' },
      expect.any(AbortSignal),
      undefined
    )
    await client.callTool({
      name: tool.name,
      arguments: { prompt: 'hello' },
      _meta: { 'claudecode/toolUseId': 'toolu_1' }
    })
    expect(call).toHaveBeenLastCalledWith(
      expect.anything(),
      tool.name,
      { prompt: 'hello' },
      expect.any(AbortSignal),
      'toolu_1'
    )
    expect(await client.callTool({ name: 'local', arguments: {} })).toMatchObject({
      content: [{ type: 'text', text: '{"count":3}' }]
    })
    expect(await client.callTool({ name: 'ads_studio', arguments: {} })).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: t('comms.toolUnavailable') }]
    })
    expect(call).toHaveBeenCalledTimes(2)
    connected = false
    expect((await client.listTools()).tools.some(({ name }) => name === tool.name)).toBe(false)
    expect(await client.callTool({ name: tool.name, arguments: {} })).toEqual({
      isError: true,
      content: [{ type: 'text', text: t('higgsfield.notConnected') }]
    })
  } finally {
    await client.close()
    await server.close()
  }
  const foreign = mcp.createServer({
    callerSessionId: 'foreign',
    spaceId: 'other',
    linear: false,
    jira: false
  })
  const other = new Client({ name: 'fixture', version: '1' })
  const [c, d] = InMemoryTransport.createLinkedPair()
  await foreign.connect(c)
  await other.connect(d)
  try {
    expect((await other.listTools()).tools.some(({ name }) => name === tool.name)).toBe(false)
  } finally {
    await other.close()
    await foreign.close()
  }
})

it('prefers local tools and formats local validation errors', async () => {
  const mcp = new MolylabMcp({
    server: { port: 1234, route: () => {} },
    store: { get: defaultState },
    sessions: { transcriptSnapshot: () => [] }
  })
  const call = vi.fn(async () => ({ content: [] }))
  mcp.registerRemoteTools({ accepts: () => true, list: async () => [], call })
  mcp.registerTool('generate_image', { count: z.number() }, async (_ctx, input) => input)
  const server = mcp.createServer({
    callerSessionId: 'session',
    spaceId: 'space',
    linear: false,
    jira: false
  })
  const client = new Client({ name: 'fixture', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  try {
    expect(
      await client.callTool({ name: 'generate_image', arguments: { count: 3 } })
    ).toMatchObject({
      content: [{ type: 'text', text: '{"count":3}' }]
    })
    const parsed = z.object({ count: z.number() }).safeParse({ count: 'bad' })
    if (parsed.success) throw new Error('Expected invalid fixture')
    expect(
      await client.callTool({ name: 'generate_image', arguments: { count: 'bad' } })
    ).toMatchObject({
      isError: true,
      content: [
        {
          type: 'text',
          text: t('comms.invalidArguments', { detail: z.prettifyError(parsed.error) })
        }
      ]
    })
    expect(call).not.toHaveBeenCalled()
    expect(await client.callTool({ name: 'ads_studio' })).toMatchObject({ content: [] })
  } finally {
    await client.close()
    await server.close()
  }
})
