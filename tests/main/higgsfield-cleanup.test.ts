import { beforeEach, expect, it, vi } from 'vitest'
import { remoteClient } from '../../src/main/higgsfield/remote'
import { discover } from '../../src/main/higgsfield/sign-in'
import { t } from '../../src/renderer/src/strings/t'

const fake = vi.hoisted(() => ({
  connect: vi.fn(),
  listTools: vi.fn(),
  callTool: vi.fn(),
  closeClient: vi.fn(),
  closeTransport: vi.fn(),
  terminateSession: vi.fn()
}))
vi.mock('@modelcontextprotocol/sdk/client/index.js', () => ({
  Client: class {
    connect = fake.connect
    listTools = fake.listTools
    callTool = fake.callTool
    close = fake.closeClient
  }
}))
vi.mock('@modelcontextprotocol/sdk/client/streamableHttp.js', () => ({
  StreamableHTTPClientTransport: class {
    close = fake.closeTransport
    terminateSession = fake.terminateSession
  }
}))
beforeEach(() => {
  vi.resetAllMocks()
  fake.connect.mockResolvedValue(undefined)
  fake.closeClient.mockResolvedValue(undefined)
  fake.closeTransport.mockResolvedValue(undefined)
  fake.terminateSession.mockResolvedValue(undefined)
})

it('preserves the original 401 and closes the transport even if cleanup fails', async () => {
  const error = { code: 401 }
  fake.callTool.mockRejectedValue(error)
  fake.terminateSession.mockRejectedValue(new Error('termination failed'))
  fake.closeClient.mockImplementation(() => {
    throw new Error('close failed')
  })
  fake.closeTransport.mockRejectedValue(new Error('transport close failed'))
  await expect(
    remoteClient(vi.fn()).call('fixture', 'balance', {}, new AbortController().signal)
  ).rejects.toBe(error)
  expect(fake.terminateSession).toHaveBeenCalledOnce()
  expect(fake.closeClient).toHaveBeenCalledOnce()
  expect(fake.closeTransport).toHaveBeenCalledOnce()
  expect(fake.terminateSession.mock.invocationCallOrder[0]).toBeLessThan(
    fake.closeClient.mock.invocationCallOrder[0]
  )
})

it('rejects repeated pagination cursors with a fixed error', async () => {
  fake.listTools.mockResolvedValue({ tools: [], nextCursor: 'same' })
  await expect(remoteClient(vi.fn()).list('fixture', new AbortController().signal)).rejects.toThrow(
    t('higgsfield.unreachableError')
  )
  expect(fake.listTools).toHaveBeenCalledTimes(2)
})

it('cancels the unauthenticated probe body before discovery continues', async () => {
  const cancel = vi.fn()
  const body = new ReadableStream({ cancel })
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response(body, {
        status: 401,
        headers: {
          'WWW-Authenticate': 'Bearer resource_metadata="https://mcp.higgsfield.ai/resource"'
        }
      })
    )
    .mockResolvedValueOnce(
      Response.json({
        resource: 'https://mcp.higgsfield.ai/mcp',
        authorization_servers: ['https://mcp.higgsfield.ai']
      })
    )
    .mockResolvedValueOnce(
      Response.json({
        authorization_endpoint: 'https://mcp.higgsfield.ai/auth',
        token_endpoint: 'https://mcp.higgsfield.ai/token',
        registration_endpoint: 'https://mcp.higgsfield.ai/register',
        code_challenge_methods_supported: ['S256']
      })
    )
  await discover(fetchImpl, new AbortController().signal)
  expect(cancel).toHaveBeenCalledOnce()
})
