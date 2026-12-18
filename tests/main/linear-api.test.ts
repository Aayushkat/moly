import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  LINEAR_API,
  LinearBusy,
  LinearForbidden,
  LinearKeyRejected,
  LinearRefused,
  LinearUnavailable,
  cleanMessage,
  linearClient
} from '../../src/main/linear/api'
import { holdsLinearKey, linearIssueUrlId } from '../../src/shared/linear'

const KEY = 'lin_api_test-1'
const schema = z.object({ ok: z.boolean() })

afterEach(() => vi.restoreAllMocks())

function reply(body: unknown, status = 200): typeof fetch {
  return vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
    )
}

const gqlError = (code: string, message = 'm'): { errors: unknown[] } => ({
  errors: [{ message, extensions: { code } }]
})

async function failure(fetchImpl: typeof fetch, key = KEY): Promise<Error> {
  try {
    await linearClient(key, { fetchImpl })('{ x }', {}, schema)
  } catch (error) {
    return error as Error
  }
  throw new Error('expected a failure')
}

it('posts the query and variables to api.linear.app with the key in Authorization, redirect error and the given signal', async () => {
  const fetchImpl = reply({ data: { ok: true } })
  const signal = new AbortController().signal
  const data = await linearClient(KEY, { fetchImpl, signal })('{ x }', { a: 1 }, schema)
  expect(data).toEqual({ ok: true })
  const [url, init] = vi.mocked(fetchImpl).mock.calls[0]
  expect(url).toBe(LINEAR_API)
  expect(init).toMatchObject({ method: 'POST', redirect: 'error', signal })
  expect(init?.headers).toMatchObject({ Authorization: KEY })
  expect(JSON.parse(String(init?.body))).toEqual({ query: '{ x }', variables: { a: 1 } })
})

it('strips one Bearer prefix', async () => {
  const fetchImpl = reply({ data: { ok: true } })
  await linearClient(KEY, { fetchImpl })('{ x }', {}, schema)
  expect(vi.mocked(fetchImpl).mock.calls[0][1]?.headers).toMatchObject({ Authorization: KEY })
})

it.each([
  [401, undefined, LinearKeyRejected],
  [200, 'AUTHENTICATION_ERROR', LinearKeyRejected],
  [403, undefined, LinearForbidden],
  [200, 'FORBIDDEN', LinearForbidden],
  [429, undefined, LinearBusy],
  [200, 'RATELIMITED', LinearBusy]
])('status %s and code %s map to the matching error', async (status, code, expected) => {
  const body = code ? gqlError(code) : { data: { ok: true } }
  expect(await failure(reply(body, status))).toBeInstanceOf(expected)
})

it('HTTP 400 with RATELIMITED gives LinearBusy; HTTP 400 with another error gives LinearRefused', async () => {
  expect(await failure(reply(gqlError('RATELIMITED'), 400))).toBeInstanceOf(LinearBusy)
  expect(await failure(reply(gqlError('INVALID_INPUT'), 400))).toBeInstanceOf(LinearRefused)
})

it("a reply with data and errors throws by the error's code", async () => {
  const body = { data: { ok: true }, ...gqlError('FORBIDDEN', 'nope') }
  const error = await failure(reply(body))
  expect(error).toBeInstanceOf(LinearForbidden)
  expect(error.message).toBe('nope')
})

it('another GraphQL error throws LinearRefused with its message cut to 300 characters, without control characters', async () => {
  const error = await failure(reply(gqlError('X', `a\u0000b\n${'c'.repeat(400)}`), 400))
  expect(error).toBeInstanceOf(LinearRefused)
  expect(error.message).toBe(`ab${'c'.repeat(298)}`)
})

it('an error message that echoes the key or Bearer <key> reaches no thrown message', async () => {
  const message = `bad ${KEY} and Bearer ${KEY}`
  const refused = await failure(reply(gqlError('X', message), 400))
  const forbidden = await failure(reply(gqlError('FORBIDDEN', message), 400))
  expect(refused.message).toBe('bad [key] and [key]')
  expect(forbidden.message).not.toContain(KEY)
  expect(cleanMessage(message, KEY)).not.toContain(KEY)
})

it.each([
  ['a network failure', vi.fn<typeof fetch>().mockRejectedValue(new Error('down'))],
  ['an abort', vi.fn<typeof fetch>().mockRejectedValue(new DOMException('t', 'TimeoutError'))],
  ['another status without errors', reply({ data: {} }, 500)],
  ['a body that is not JSON', reply('<html>', 200)],
  ['a reply that fails the schema', reply({ data: { ok: 'yes' } })]
])('%s throws LinearUnavailable', async (_name, fetchImpl) => {
  expect(await failure(fetchImpl)).toBeInstanceOf(LinearUnavailable)
})

it.each([
  [401, LinearKeyRejected],
  [403, LinearForbidden]
])('a body that is not JSON with status %i falls back to the status', async (status, expected) => {
  expect(await failure(reply('<html>', status))).toBeInstanceOf(expected)
})

it('no thrown error and no console call holds the key', async () => {
  const logs = ['log', 'warn', 'error', 'info', 'debug'].map((method) =>
    vi.spyOn(console, method as 'log').mockImplementation(() => {})
  )
  const errors = [
    await failure(vi.fn<typeof fetch>().mockRejectedValue(new Error(`boom ${KEY}`))),
    await failure(reply(gqlError('X', `echo ${KEY}`), 400)),
    await failure(reply(`${KEY}`, 502))
  ]
  expect(JSON.stringify(errors.map((e) => [e.message, e.cause]))).not.toContain(KEY)
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain(KEY)
})

it('holdsLinearKey needs a Linear server with a headerSecretRef', () => {
  const server = {
    id: 's',
    name: 'linear',
    transport: 'http',
    url: 'https://mcp.linear.app/mcp'
  } as const
  expect(holdsLinearKey(server)).toBe(false)
  expect(holdsLinearKey({ ...server, headerSecretRef: 'ref' })).toBe(true)
  expect(holdsLinearKey({ ...server, url: 'https://example.com', headerSecretRef: 'ref' })).toBe(
    false
  )
  expect(holdsLinearKey({ id: 's', name: 'l', transport: 'stdio', command: 'x' })).toBe(false)
})

it('linearIssueUrlId accepts a slug URL and refuses http, another host, a bad workspace and a mismatched path', () => {
  expect(linearIssueUrlId('https://linear.app/acme/issue/ENG-12/some-slug')).toEqual({
    workspace: 'acme',
    id: 'ENG-12'
  })
  expect(linearIssueUrlId('https://linear.app/acme/issue/ENG-12')).toEqual({
    workspace: 'acme',
    id: 'ENG-12'
  })
  expect(linearIssueUrlId('http://linear.app/acme/issue/ENG-12')).toBeNull()
  expect(linearIssueUrlId('https://example.com/moly/issue/ENG-12')).toBeNull()
  expect(linearIssueUrlId('https://linear.app/-bad/issue/ENG-12')).toBeNull()
  expect(linearIssueUrlId('https://linear.app/acme/team/ENG-12')).toBeNull()
  expect(linearIssueUrlId('https://linear.app/acme/issue/not an id')).toBeNull()
})
