import { afterEach, expect, inject, it } from 'vitest'
import { z } from 'zod'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { WithImages } from '../../src/main/comms/command-registry'
import { MolylabMcp, type MolylabContext } from '../../src/main/comms/molylab-mcp'
import {
  cappedImages,
  cutText,
  registerScriptTools,
  SCRIPT_IMAGES,
  SCRIPT_TEXT_MAX
} from '../../src/main/comms/script-tools'
import type { StateStore } from '../../src/main/store'
import type { AppState } from '../../src/shared/types'
import { sessionOf } from '../fixtures/session'

const state = {
  sessions: [
    sessionOf('plain'),
    sessionOf('checker', { checker: { chain: 'c', item: 'W1', step: 'review', reminders: 0 } })
  ]
} as unknown as AppState

const clients: Client[] = []
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()))
})

function setUp(): { mcp: MolylabMcp; replied: (() => void)[] } {
  const mcp = new MolylabMcp({
    server: { port: 0, route: () => {} },
    store: { get: () => state } as Pick<StateStore, 'get'>,
    sessions: { transcriptSnapshot: () => [] }
  })
  registerScriptTools(mcp, inject('scriptWorker'))
  return { mcp, replied: [] }
}

async function connect(
  { mcp, replied }: ReturnType<typeof setUp>,
  session = 'plain'
): Promise<Client> {
  const ctx: MolylabContext = { callerSessionId: session, spaceId: 's', linear: false, jira: false }
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await mcp.createServer(ctx, (action) => replied.push(action)).connect(serverSide)
  const client = new Client({ name: 'test', version: '1' })
  clients.push(client)
  await client.connect(clientSide)
  return client
}

type Content = { type: string; text?: string; data?: string }

async function script(
  client: Client,
  tool: 'moly_read' | 'moly_run',
  code: string
): Promise<{ isError: boolean; text: string; content: Content[] }> {
  const result = await client.callTool({ name: tool, arguments: { description: 'test', code } })
  const content = result.content as Content[]
  return { isError: result.isError === true, text: content[0].text ?? '', content }
}

it('answers a snippet that calls five commands in one call, with their images and a last line naming them', async () => {
  const setup = setUp()
  let restarts = 0
  const restart = (): void => void restarts++
  setup.mcp.registerTool('count', { n: z.number() }, async (_ctx, { n }) => n * 2, 'Counts', {
    access: 'read',
    area: 'sessions'
  })
  setup.mcp.registerTool(
    'picture',
    {},
    async () => new WithImages('pic', [{ data: 'AAAA', mimeType: 'image/png' }]),
    'Draws',
    { access: 'read', area: 'sessions', afterReply: restart }
  )
  const client = await connect(setup)

  const result = await script(
    client,
    'moly_read',
    `const ns = await Promise.all([1, 2, 3].map((n) => moly.json('count', { n })))
     const a = await moly.json('picture')
     const b = await moly.json('picture')
     return { ns, pics: [a, b] }`
  )

  expect(result.isError).toBe(false)
  expect(result.text).toBe(
    '{"ns":[2,4,6],"pics":["pic","pic"]}\nMoly commands called: count ×3, picture ×2'
  )
  expect(result.content.slice(1)).toEqual([
    { type: 'image', data: 'AAAA', mimeType: 'image/png' },
    { type: 'image', data: 'AAAA', mimeType: 'image/png' }
  ])
  expect(restarts).toBe(0)
  for (const action of setup.replied) action()
  expect(restarts).toBe(1)
})

it('runs the action of a command that finishes after the reply as soon as it finishes', async () => {
  const setup = setUp()
  let restarts = 0
  let finish: () => void = () => {}
  const finished = new Promise<void>((resolve) => (finish = resolve))
  let done: () => void = () => {}
  setup.mcp.registerTool(
    'late',
    {},
    async () => {
      await finished
      done()
      return 'ok'
    },
    'Late',
    { access: 'write', area: 'work', afterReply: () => void restarts++ }
  )
  const client = await connect(setup)

  const result = await script(client, 'moly_run', `moly.json('late'); return 1`)
  expect(result.text).toBe('1\nMoly commands called: late')
  for (const action of setup.replied) action()
  const dispatched = new Promise<void>((resolve) => (done = resolve))
  finish()
  await dispatched
  await new Promise((resolve) => setImmediate(resolve))
  expect(restarts).toBe(1)
})

it('moly_read refuses a write command; moly_run runs it', async () => {
  const setup = setUp()
  let writes = 0
  setup.mcp.registerTool('change', {}, async () => ++writes, 'Changes', {
    access: 'write',
    area: 'work'
  })
  const client = await connect(setup)

  const read = await script(client, 'moly_read', `return await moly.json('change')`)
  expect(read.isError).toBe(true)
  expect(read.text).toContain('change changes something, so moly_read cannot call it')
  expect(writes).toBe(0)

  const run = await script(client, 'moly_run', `return await moly.json('change')`)
  expect(run.text).toBe('1\nMoly commands called: change')
  expect(writes).toBe(1)
})

it('a checker never sees the script tools, and a script reaches only what its session may call', async () => {
  const setup = setUp()
  setup.mcp.registerTool('report', {}, async () => 'reported', 'Reports a check', {
    access: 'write',
    area: 'work',
    forCheckers: true
  })
  setup.mcp.registerTool('hidden', {}, async () => 'secret', 'Hidden thing', {
    access: 'read',
    area: 'work',
    available: () => false
  })

  const checker = await connect(setup, 'checker')
  expect((await checker.listTools()).tools.map(({ name }) => name)).toEqual(['report'])
  expect(
    (
      await checker.callTool({
        name: 'moly_run',
        arguments: { description: 'x', code: 'return 1' }
      })
    ).isError
  ).toBe(true)

  const plain = await connect(setup)
  expect((await plain.listTools()).tools.map(({ name }) => name)).toEqual(
    expect.arrayContaining(['moly_search', 'moly_read', 'moly_run'])
  )
  const hidden = await script(plain, 'moly_read', `return await moly.json('hidden')`)
  expect(hidden.text).toContain('No command named hidden in this session')
  const nested = await script(plain, 'moly_run', `return await moly.json('moly_run', {})`)
  expect(nested.text).toContain('No command named moly_run in this session')
})

it('moly_search lists only commands the session may call, with their schemas', async () => {
  const setup = setUp()
  setup.mcp.registerTool('read_thing', { id: z.string() }, async () => 1, 'Reads a widget', {
    access: 'read',
    area: 'sessions'
  })
  setup.mcp.registerTool('secret_thing', {}, async () => 1, 'Reads a widget too', {
    access: 'read',
    area: 'sessions',
    available: () => false
  })
  const client = await connect(setup)

  const result = await client.callTool({
    name: 'moly_search',
    arguments: { description: 'find', query: 'widget' }
  })
  const found = JSON.parse((result.content as Content[])[0].text ?? '') as {
    commands: { name: string; access: string; inputSchema: { required: string[] } }[]
  }
  expect(found.commands).toHaveLength(1)
  expect(found.commands[0]).toMatchObject({
    name: 'read_thing',
    access: 'read',
    inputSchema: { required: ['id'] }
  })
})

it('an abort from the agent reaches the tool, which hands it to the sandbox', async () => {
  const setup = setUp()
  let aborted: () => void = () => {}
  const reached = new Promise<void>((resolve) => (aborted = resolve))
  let started: () => void = () => {}
  const running = new Promise<void>((resolve) => (started = resolve))
  setup.mcp.registerMcpOnlyTool({
    name: 'waits',
    description: 'Waits',
    shape: {},
    run: (_ctx, _input, signal) => {
      signal.addEventListener('abort', aborted)
      started()
      return new Promise(() => {})
    }
  })
  const client = await connect(setup)
  const abort = new AbortController()

  const call = client.callTool({ name: 'waits', arguments: {} }, undefined, {
    signal: abort.signal
  })
  await running
  abort.abort()

  await expect(call).rejects.toThrow()
  await reached
})

it('cuts long text with a marker and caps images in count and size', () => {
  const long = 'a'.repeat(SCRIPT_TEXT_MAX + 5)
  expect(cutText(long)).toBe(
    `${'a'.repeat(SCRIPT_TEXT_MAX)}\n[Cut: showing ${SCRIPT_TEXT_MAX} of ${SCRIPT_TEXT_MAX + 5} characters. Return less, for example only the fields you need.]`
  )
  expect(cutText('abc')).toBe('abc')

  const small = { data: 'A'.repeat(10), mimeType: 'image/png' }
  const huge = { data: 'B'.repeat(SCRIPT_IMAGES.base64Chars), mimeType: 'image/png' }
  const { kept, leftOut } = cappedImages([small, huge, small, small, small, small])
  expect(kept).toEqual([small, small, small, small])
  expect(leftOut).toBe(2)
})
