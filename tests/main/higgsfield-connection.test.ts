import { afterEach, expect, it, vi, type Mock } from 'vitest'
import { connectionLabel, HiggsfieldConnections } from '../../src/main/higgsfield/connection'
import { defaultState } from '../../src/main/store'
import { t } from '../../src/renderer/src/strings/t'
import type { HiggsfieldRemote } from '../../src/main/higgsfield/remote'
import type { AppState, HiggsfieldAccount, Space } from '../../src/shared/types'
import type { SecretStore } from '../../src/main/secrets/owned'
import { macKeychainStore } from '../../src/main/secrets/mac-keychain'
import { createHash } from 'node:crypto'

const http = vi.hoisted(() => ({
  handler: undefined as
    | undefined
    | ((
        req: { url: string; method: string },
        res: { setHeader: () => void; end: (text: string) => void; writeHead: () => void }
      ) => void),
  closed: true
}))
vi.mock('node:http', () => ({
  createServer: (handler: typeof http.handler) => {
    http.handler = handler
    return {
      once: () => {},
      listen: (_port: number, _host: string, ready: () => void) => {
        http.closed = false
        ready()
      },
      address: () => ({ port: 49152 }),
      closeAllConnections: () => {},
      close: (done: () => void) => {
        http.closed = true
        done()
      }
    }
  }
}))
const connections: HiggsfieldConnections[] = []
afterEach(async () => {
  await Promise.all(connections.map((connection) => connection.dispose()))
  connections.length = 0
  vi.useRealTimers()
})

function idToken(claims: object): string {
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'RS256' })}.${part(claims)}.signature`
}

function restart(f: { state: AppState; secrets: SecretStore }): HiggsfieldConnections {
  const restarted = new HiggsfieldConnections({
    store: {
      get: () => f.state,
      update: (change) => {
        change(f.state)
        return f.state
      }
    },
    secrets: f.secrets,
    openBrowser: async () => {}
  })
  connections.push(restarted)
  return restarted
}

function setup(
  options: {
    callback?: boolean
    badState?: boolean
    expires?: number
    oversized?: boolean
    browserFails?: boolean
    callbackError?: 'error' | 'missingCode'
    email?: string
  } = {}
): {
  connection: HiggsfieldConnections
  add: () => Promise<string>
  account: () => HiggsfieldAccount | undefined
  opened: ReturnType<typeof Promise.withResolvers<void>>
  space: Space
  state: AppState
  values: Map<string, string>
  secrets: SecretStore
  changed: Mock<() => void>
  list: Mock<HiggsfieldRemote['list']>
  fetchImpl: Mock<typeof fetch>
  openBrowser: Mock<(url: string) => Promise<void>>
  remote: Mock<HiggsfieldRemote['call']>
  refreshes: () => number
  rejectRefresh: (status?: number) => void
} {
  const state = defaultState()
  const space = state.spaces[0]
  const values = new Map<string, string>()
  const secrets: SecretStore = {
    read: async (service, account) => values.get(`${service}/${account}`) ?? null,
    write: async (service, account, value) => {
      values.set(`${service}/${account}`, value)
    },
    remove: async (service, account) => {
      values.delete(`${service}/${account}`)
    },
    refusal: macKeychainStore().refusal
  }
  let authorize: URL | undefined
  let refreshes = 0
  let rejectRefresh = 0
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    if (url.endsWith('/mcp'))
      return new Response(null, {
        status: 401,
        headers: {
          'WWW-Authenticate': 'Bearer resource_metadata="https://mcp.higgsfield.ai/resource"'
        }
      })
    if (url.endsWith('/resource'))
      return Response.json({
        resource: 'https://mcp.higgsfield.ai/mcp',
        authorization_servers: ['https://mcp.higgsfield.ai']
      })
    if (url.endsWith('/.well-known/oauth-authorization-server'))
      return Response.json({
        authorization_endpoint: 'https://mcp.higgsfield.ai/login',
        token_endpoint: 'https://mcp.higgsfield.ai/token',
        registration_endpoint: 'https://mcp.higgsfield.ai/register',
        code_challenge_methods_supported: ['S256']
      })
    if (url.endsWith('/register')) {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token']
      })
      return Response.json({ client_id: 'fixture-client' })
    }
    if (url.endsWith('/token')) {
      const body = new URLSearchParams(String(init?.body))
      if (body.get('grant_type') === 'refresh_token') {
        refreshes++
        if (rejectRefresh)
          return Response.json({ error: 'invalid_grant' }, { status: rejectRefresh })
      } else {
        expect(
          createHash('sha256')
            .update(body.get('code_verifier') ?? '')
            .digest('base64url')
        ).toBe(authorize?.searchParams.get('code_challenge'))
        expect(body.get('resource')).toBe('https://mcp.higgsfield.ai/mcp')
      }
      return Response.json({
        access_token: options.oversized ? 'x'.repeat(4000) : `fixture-access-${refreshes}`,
        refresh_token: 'fixture-refresh',
        expires_in: body.get('grant_type') === 'refresh_token' ? 3600 : (options.expires ?? 3600),
        token_type: 'Bearer',
        ...(options.email && body.get('grant_type') !== 'refresh_token'
          ? { id_token: idToken({ email: options.email }) }
          : {})
      })
    }
    throw new Error('unexpected fixture request')
  })
  const opened = Promise.withResolvers<void>()
  const openBrowser = vi.fn(async (url: string) => {
    opened.resolve()
    if (options.browserFails) throw new Error('private browser detail')
    authorize = new URL(url)
    if (options.callback === false) return
    const callback = new URL(authorize.searchParams.get('redirect_uri') ?? '')
    callback.search = new URLSearchParams({
      state: options.badState ? 'wrong' : (authorize.searchParams.get('state') ?? ''),
      code: 'fixture-code'
    }).toString()
    if (options.callbackError === 'error') callback.searchParams.set('error', 'denied')
    if (options.callbackError === 'missingCode') callback.searchParams.delete('code')
    http.handler?.(
      { url: callback.pathname + callback.search, method: 'GET' },
      {
        setHeader: () => {},
        writeHead: () => {},
        end: (text) => {
          expect(text).toBe(
            t(
              options.badState || options.callbackError
                ? 'higgsfield.callbackFailed'
                : 'higgsfield.returnToApp'
            )
          )
        }
      }
    )
  })
  const remote = vi.fn<HiggsfieldRemote['call']>(async () => ({
    content: [{ type: 'text' as const, text: 'generated' }]
  }))
  const list = vi.fn<HiggsfieldRemote['list']>(async () => [
    { name: 'generate_image', inputSchema: { type: 'object' } },
    { name: 'ads_studio', inputSchema: { type: 'object' } }
  ])
  const changed = vi.fn()
  const connection = new HiggsfieldConnections({
    changed,
    store: {
      get: () => state,
      update: (change) => {
        change(state)
        return state
      }
    },
    secrets,
    fetchImpl,
    openBrowser,
    remote: {
      list,
      call: remote
    }
  })
  connections.push(connection)
  const account = (): HiggsfieldAccount | undefined => state.higgsfieldAccounts.at(-1)
  return {
    connection,
    account,
    add: async () => {
      await connection.add()
      const id = account()?.id ?? ''
      space.identity.higgsfieldAccountId = id
      return id
    },
    opened,
    space,
    state,
    values,
    secrets,
    changed,
    list,
    fetchImpl,
    openBrowser,
    remote,
    refreshes: () => refreshes,
    rejectRefresh: (status = 400) => {
      rejectRefresh = status
    }
  }
}

it('signs in using discovered endpoints, keeps four separate secrets and no secret in state', async () => {
  const f = setup()
  const id = await f.add()
  expect(f.connection.status(id)).toBe('connected')
  expect(f.state.higgsfieldAccounts).toEqual([
    { id, label: 'Higgsfield', signedOut: false, createdAt: expect.any(String) }
  ])
  expect([...f.values.keys()].sort()).toEqual(
    ['accessToken', 'clientId', 'expiresAt', 'refreshToken'].map(
      (field) => `molylab:higgsfield:${id}/${field}`
    )
  )
  expect(JSON.stringify(f.state)).not.toMatch(
    /fixture-access|fixture-refresh|fixture-code|fixture-client/
  )
  expect((await f.connection.list(f.space.id)).map((tool) => tool.name)).toEqual(['generate_image'])
  expect(await f.connection.call(f.space.id, 'generate_image', { prompt: 'hello' })).toEqual({
    content: [{ type: 'text', text: 'generated' }]
  })
})

it('labels a connection with the id_token email, or Higgsfield, Higgsfield 2, …', async () => {
  const f = setup({ email: 'artist@example.com' })
  await f.connection.add()
  expect(f.account()?.label).toBe('artist@example.com')
  expect(JSON.stringify(f.state)).not.toContain('signature')
  expect(connectionLabel(null, [])).toBe('Higgsfield')
  expect(connectionLabel(null, ['Higgsfield'])).toBe('Higgsfield 2')
  expect(connectionLabel(null, ['Higgsfield', 'Higgsfield 2'])).toBe('Higgsfield 3')
  expect(connectionLabel(null, ['Higgsfield 2'])).toBe('Higgsfield')
  const plain = setup()
  await plain.connection.add()
  await plain.connection.add()
  expect(plain.state.higgsfieldAccounts.map(({ label }) => label)).toEqual([
    'Higgsfield',
    'Higgsfield 2'
  ])
  expect(new Set(plain.state.higgsfieldAccounts.map(({ id }) => id)).size).toBe(2)
})

it('ignores an id_token without a usable email claim', async () => {
  const { idTokenEmail } = await import('../../src/main/higgsfield/sign-in')
  expect(idTokenEmail({ id_token: idToken({ email: 'a@example.com' }) })).toBe('a@example.com')
  for (const response of [
    {},
    { id_token: 'not-a-jwt' },
    { id_token: 'a.%%%.c' },
    { id_token: idToken({ sub: 'user' }) },
    { id_token: idToken({ email: '' }) },
    { id_token: idToken({ email: 42 }) }
  ])
    expect(idTokenEmail(response)).toBeNull()
})

it('signs in again into the same connection and takes the new email as its label', async () => {
  const f = setup({ email: 'first@example.com' })
  const id = await f.add()
  Object.assign(f.state.higgsfieldAccounts[0], { label: 'old@example.com', signedOut: true })
  await f.connection.signInAgain(id)
  expect(f.state.higgsfieldAccounts).toHaveLength(1)
  expect(f.account()).toMatchObject({ id, label: 'first@example.com', signedOut: false })
  await expect(f.connection.signInAgain('missing')).rejects.toThrow(t('higgsfield.unknown'))
})

it('shows tools only to spaces with an assigned, connected, not signed-out connection', async () => {
  const f = setup()
  await f.connection.add()
  expect(await f.connection.list(f.space.id)).toEqual([])
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.notConnected')
  )
  const id = f.account()?.id ?? ''
  f.space.identity.higgsfieldAccountId = id
  expect(await f.connection.list(f.space.id)).toHaveLength(1)
  f.state.higgsfieldAccounts[0].signedOut = true
  expect(await f.connection.list(f.space.id)).toEqual([])
  f.space.identity.higgsfieldAccountId = 'missing'
  expect(await f.connection.list(f.space.id)).toEqual([])
  expect(f.list).toHaveBeenCalledTimes(1)
})

it('shares one refresh, queue and tool list between spaces using one connection', async () => {
  const f = setup({ expires: 60 })
  const id = await f.add()
  const other: Space = {
    ...structuredClone(f.space),
    id: 'other',
    identity: { ...f.space.identity, higgsfieldAccountId: id }
  }
  f.state.spaces.push(other)
  await Promise.all([
    f.connection.call(f.space.id, 'balance', {}),
    f.connection.call(other.id, 'balance', {})
  ])
  expect(f.refreshes()).toBe(1)
  expect(await f.connection.list(f.space.id)).toEqual(await f.connection.list(other.id))
  expect(f.list).toHaveBeenCalledTimes(1)
})

it('keeps refresh, status and tools separate per connection', async () => {
  const f = setup({ expires: 60 })
  const first = await f.add()
  await f.connection.add()
  const second = f.account()?.id ?? ''
  f.state.spaces.push({
    ...structuredClone(f.space),
    id: 'other',
    identity: { ...f.space.identity, higgsfieldAccountId: second }
  })
  await f.connection.call(f.space.id, 'balance', {})
  await f.connection.call('other', 'balance', {})
  expect(f.refreshes()).toBe(2)
  await f.connection.list(f.space.id)
  await f.connection.list('other')
  expect(f.list).toHaveBeenCalledTimes(2)
  f.remote.mockRejectedValueOnce(new Error('private remote detail'))
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.unreachableError')
  )
  expect(f.connection.status(first)).toBe('unreachable')
  expect(f.connection.status(second)).toBe('connected')
})

it('removes a connection: keychain items, assignments in every space and its tool list', async () => {
  const f = setup()
  const id = await f.add()
  f.state.spaces.push({ ...structuredClone(f.space), id: 'other' })
  f.state.projects.push({
    id: 'project',
    spaceId: f.space.id,
    name: 'Fixture',
    slug: 'fixture',
    repoPath: '/fixture',
    secrets: [],
    overrides: {}
  })
  await f.connection.list(f.space.id)
  await f.connection.remove(id)
  expect(f.values.size).toBe(0)
  expect(f.state.higgsfieldAccounts).toEqual([])
  expect(f.state.spaces.map(({ identity }) => identity.higgsfieldAccountId)).toEqual([null, null])
  expect(await f.connection.list(f.space.id)).toEqual([])
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.notConnected')
  )
  expect(() => f.connection.status(id)).toThrow(t('higgsfield.unknown'))
  f.state.higgsfieldAccounts.push({ id, label: 'Again', signedOut: false, createdAt: '' })
  f.space.identity.higgsfieldAccountId = id
  for (const field of ['clientId', 'accessToken', 'refreshToken', 'expiresAt'])
    f.values.set(`molylab:higgsfield:${id}/${field}`, field === 'expiresAt' ? '9e15' : field)
  await f.connection.list(f.space.id)
  expect(f.list).toHaveBeenCalledTimes(2)
})

it('keeps the connection when its keychain items cannot be deleted', async () => {
  const f = setup()
  const id = await f.add()
  f.secrets.remove = async () => {
    throw new Error('private detail')
  }
  await expect(f.connection.remove(id)).rejects.toThrow(t('higgsfield.disconnectFailed'))
  expect(f.account()?.id).toBe(id)
  expect(f.space.identity.higgsfieldAccountId).toBe(id)
})

it('cancels a pending sign-in again when its connection is removed', async () => {
  const f = setup()
  const id = await f.add()
  const opened = Promise.withResolvers<void>()
  f.openBrowser.mockImplementation(() => {
    opened.resolve()
    return new Promise<void>(() => {})
  })
  const pending = f.connection.signInAgain(id).catch((error: Error) => error.message)
  await opened.promise
  await f.connection.remove(id)
  expect(await pending).toBe(t('higgsfield.cancelled'))
  expect(http.closed).toBe(true)
  expect(f.values.size).toBe(0)
  expect(f.state.higgsfieldAccounts).toEqual([])
})

it('persists signed out on the connection across restarts; unreachable stays in memory', async () => {
  const f = setup({ expires: 60 })
  const id = await f.add()
  const transient = f.fetchImpl.getMockImplementation()
  if (!transient) throw new Error('Missing fixture fetch')
  f.fetchImpl.mockImplementation(async (input, init) =>
    String(input).endsWith('/token') ? new Response(null, { status: 503 }) : transient(input, init)
  )
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.unreachableError')
  )
  expect(f.connection.status(id)).toBe('unreachable')
  expect(f.account()?.signedOut).toBe(false)
  expect(restart(f).status(id)).toBe('connected')
  f.fetchImpl.mockImplementation(transient)
  f.rejectRefresh()
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.signedOutError')
  )
  expect(f.account()?.signedOut).toBe(true)
  expect(f.changed).toHaveBeenCalledTimes(2)
  const restarted = restart(f)
  expect(restarted.status(id)).toBe('signedOut')
  await expect(restarted.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.signedOutError')
  )
})

it('ignores a mismatched callback state and keeps waiting', async () => {
  const f = setup({ badState: true })
  const pending = f.connection.add()
  const result = expect(pending).rejects.toThrow(t('higgsfield.cancelled'))
  await f.opened.promise
  await Promise.resolve()
  expect(f.values.size).toBe(0)
  expect(http.closed).toBe(false)
  f.connection.cancel()
  await result
  expect(f.state.higgsfieldAccounts).toEqual([])
})

it('cancels a pending sign-in and clears its listener and timeout', async () => {
  const f = setup({ callback: false })
  const pending = f.connection.add()
  const result = expect(pending).rejects.toThrow(t('higgsfield.cancelled'))
  await f.opened.promise
  f.connection.cancel()
  await result
  expect(http.closed).toBe(true)
  expect(f.state.higgsfieldAccounts).toEqual([])
})

it('times out after five minutes and clears its listener', async () => {
  const f = setup({ callback: false })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const pending = f.connection.add()
  const result = expect(pending).rejects.toThrow(t('higgsfield.timedOut'))
  await f.opened.promise
  await vi.advanceTimersByTimeAsync(300_000)
  await result
  expect(vi.getTimerCount()).toBe(0)
  expect(f.state.higgsfieldAccounts).toEqual([])
})

it('retries one 401 and sanitizes refresh failure without changing sessions', async () => {
  const f = setup()
  const id = await f.add()
  f.remote.mockRejectedValueOnce({ code: 401 })
  await f.connection.call(f.space.id, 'balance', {})
  expect(f.refreshes()).toBe(1)
  expect(f.remote).toHaveBeenCalledTimes(2)
  f.remote.mockRejectedValueOnce({ code: 401 })
  f.rejectRefresh()
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.signedOutError')
  )
  expect(f.connection.status(id)).toBe('signedOut')
  expect(f.state.sessions).toEqual([])
})

it('sanitizes remote transport failures', async () => {
  const f = setup()
  const id = await f.add()
  f.remote.mockRejectedValue(new Error('private remote detail'))
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.unreachableError')
  )
  expect(f.connection.status(id)).toBe('unreachable')
  expect(f.remote).toHaveBeenCalledTimes(1)
})

it('rejects an oversized secret before writing any keychain item', async () => {
  const f = setup({ oversized: true })
  await expect(f.connection.add()).rejects.toThrow(t('errors.keychain.tooLong'))
  expect(f.values.size).toBe(0)
  expect(f.state.higgsfieldAccounts).toEqual([])
  expect(http.closed).toBe(true)
})

it('cleans up the listener when the browser cannot open', async () => {
  const f = setup({ browserFails: true })
  await expect(f.connection.add()).rejects.toThrow(t('higgsfield.signInFailed'))
  expect(http.closed).toBe(true)
  expect(f.values.size).toBe(0)
})

it('notifies sessions on add and remove, but not during refresh', async () => {
  const f = setup({ expires: 60 })
  const id = await f.add()
  expect(f.changed).toHaveBeenCalledTimes(1)
  await f.connection.call(f.space.id, 'balance', {})
  expect(f.changed).toHaveBeenCalledTimes(1)
  await f.connection.remove(id)
  expect(f.changed).toHaveBeenCalledTimes(2)
})

it('does not retry a second 401 or expose a remote tool error', async () => {
  const f = setup()
  await f.add()
  f.remote.mockRejectedValue({ code: 401, message: 'private detail' })
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.unreachableError')
  )
  expect(f.remote).toHaveBeenCalledTimes(2)
  expect(f.refreshes()).toBe(1)
})

it('reports missing keychain credentials as signed out after restart', async () => {
  const f = setup()
  const id = await f.add()
  f.values.clear()
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.signedOutError')
  )
  expect(f.connection.status(id)).toBe('signedOut')
})

it('cancels even while the browser helper has not returned', async () => {
  const f = setup({ callback: false })
  f.openBrowser.mockImplementation(() => {
    f.opened.resolve()
    return new Promise<void>(() => {})
  })
  const pending = f.connection.add().catch((error: Error) => error.message)
  await f.opened.promise
  f.connection.cancel()
  expect(await pending).toBe(t('higgsfield.cancelled'))
  expect(http.closed).toBe(true)
})

it('removes a partially written credential and reports a storage error without details', async () => {
  const f = setup()
  const write = f.secrets.write
  let writes = 0
  f.secrets.write = async (...args) => {
    if (++writes === 3) throw new Error('private keychain detail')
    await write(...args)
  }
  await expect(f.connection.add()).rejects.toThrow(t('higgsfield.storageFailed'))
  expect(f.values.size).toBe(0)
  expect(f.state.higgsfieldAccounts).toEqual([])
})

it('keeps other Moly tools discoverable when Higgsfield is signed out', async () => {
  const f = setup({ expires: 60 })
  const id = await f.add()
  f.rejectRefresh()
  expect(await f.connection.list(f.space.id)).toEqual([])
  expect(f.connection.status(id)).toBe('signedOut')
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.signedOutError')
  )
})

it('adds nothing when sign-in fails', async () => {
  const f = setup()
  f.fetchImpl.mockRejectedValue(new Error('private network detail'))
  await expect(f.connection.add()).rejects.toThrow(t('higgsfield.signInFailed'))
  expect(f.state.higgsfieldAccounts).toEqual([])
  expect(http.closed).toBe(true)
})

it('shares a single token refresh between concurrent calls', async () => {
  const f = setup({ expires: 60 })
  await f.add()
  await Promise.all([
    f.connection.call(f.space.id, 'balance', {}),
    f.connection.call(f.space.id, 'balance', {})
  ])
  expect(f.refreshes()).toBe(1)
  expect(f.remote).toHaveBeenCalledTimes(2)
})

it('forwards MCP error results unchanged but sanitizes transport failures', async () => {
  const f = setup()
  const id = await f.add()
  const result = { isError: true, content: [{ type: 'text' as const, text: 'remote detail' }] }
  f.remote.mockResolvedValueOnce(result)
  expect(await f.connection.call(f.space.id, 'balance', {})).toBe(result)
  expect(f.connection.status(id)).toBe('connected')
  f.remote.mockRejectedValueOnce(new Error('fixture-access'))
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.unreachableError')
  )
})

it('stops active calls and prevents queued calls from opening new transports on shutdown', async () => {
  vi.useFakeTimers()
  const f = setup()
  await f.add()
  const started = Promise.withResolvers<void>()
  f.remote.mockImplementation(async (_token, _name, _input, signal) => {
    started.resolve()
    await new Promise<void>((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(new Error()), { once: true })
    )
    return { content: [] }
  })
  const first = f.connection.call(f.space.id, 'balance', {}).catch(() => {})
  const queued = f.connection.call(f.space.id, 'balance', {}).catch(() => {})
  await started.promise
  const closing = f.connection.dispose()
  await vi.advanceTimersByTimeAsync(40_001)
  await closing
  expect(f.remote).toHaveBeenCalledTimes(1)
  await Promise.all([first, queued])
})

it.each([503, 'network'] as const)(
  'retries transient refresh failure %s with stored credentials',
  async (failure) => {
    const f = setup({ expires: 60 })
    const id = await f.add()
    const original = f.fetchImpl.getMockImplementation()
    if (!original) throw new Error('Missing fixture fetch')
    f.fetchImpl.mockImplementation(async (input, init) => {
      if (String(input).endsWith('/token')) {
        if (failure === 'network') throw new Error('private detail')
        return new Response(null, { status: failure })
      }
      return original(input, init)
    })
    await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
      t('higgsfield.unreachableError')
    )
    expect(f.connection.status(id)).toBe('unreachable')
    expect(f.account()?.signedOut).toBe(false)
    f.fetchImpl.mockImplementation(original)
    await f.connection.call(f.space.id, 'balance', {})
    expect(f.connection.status(id)).toBe('connected')
  }
)

it('commits sign-in again when cancelled during credential writes', async () => {
  const f = setup()
  const id = await f.add()
  f.state.higgsfieldAccounts[0].signedOut = true
  const write = f.secrets.write
  f.secrets.write = async (...args) => {
    f.connection.cancel()
    await write(...args)
  }
  await f.connection.signInAgain(id)
  expect(f.connection.status(id)).toBe('connected')
  expect(f.account()?.signedOut).toBe(false)
  expect(f.values.size).toBe(4)
})

it('runs remote calls concurrently while sharing the refresh', async () => {
  const f = setup({ expires: 60 })
  await f.add()
  const second = Promise.withResolvers<void>()
  let calls = 0
  f.remote.mockImplementation(async () => {
    if (++calls === 2) second.resolve()
    await second.promise
    return { content: [] }
  })
  await Promise.all([
    f.connection.call(f.space.id, 'balance', {}),
    f.connection.call(f.space.id, 'balance', {})
  ])
  expect(f.refreshes()).toBe(1)
})

it.each(['error', 'missingCode'] as const)(
  'rejects a matching callback with %s',
  async (callbackError) => {
    const f = setup({ callbackError })
    await expect(f.connection.add()).rejects.toThrow(t('higgsfield.signInFailed'))
    expect(http.closed).toBe(true)
    expect(f.values.size).toBe(0)
  }
)

it('caches filtered tools and invalidates on sign-in again', async () => {
  const f = setup()
  const id = await f.add()
  expect(await f.connection.list(f.space.id)).toEqual(await f.connection.list(f.space.id))
  expect(f.list).toHaveBeenCalledTimes(1)
  await f.connection.signInAgain(id)
  await f.connection.list(f.space.id)
  expect(f.list).toHaveBeenCalledTimes(2)
})

it('reports a keychain read exception as retryable', async () => {
  const f = setup()
  const id = await f.add()
  const read = f.secrets.read
  f.secrets.read = async () => {
    throw new Error('private detail')
  }
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.unreachableError')
  )
  expect(f.account()?.signedOut).toBe(false)
  f.secrets.read = read
  await f.connection.call(f.space.id, 'balance', {})
  expect(f.connection.status(id)).toBe('connected')
})

it.each(['clientId', 'accessToken', 'refreshToken', 'expiresAt'])(
  'retries after a refresh storage exception writing %s',
  async (field) => {
    const f = setup({ expires: 60 })
    const id = await f.add()
    const write = f.secrets.write
    f.secrets.write = async (service, account, value) => {
      if (account === field) throw new Error('private detail')
      await write(service, account, value)
    }
    await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
      t('higgsfield.unreachableError')
    )
    expect(f.account()?.signedOut).toBe(false)
    f.secrets.write = write
    await f.connection.call(f.space.id, 'balance', {})
    expect(f.connection.status(id)).toBe('connected')
  }
)

it('marks the connection signed out with a typed cleanup error when sign-in again cannot store', async () => {
  const f = setup()
  const id = await f.add()
  f.secrets.write = async () => {
    throw new Error('private detail')
  }
  f.secrets.remove = async () => {
    throw new Error('private detail')
  }
  await expect(f.connection.signInAgain(id)).rejects.toThrow(t('higgsfield.disconnectFailed'))
  expect(f.account()?.signedOut).toBe(true)
})

it('aborts a forwarded call when the agent cancels it', async () => {
  const f = setup()
  await f.add()
  const started = Promise.withResolvers<void>()
  f.remote.mockImplementation(async (_token, _name, _input, signal) => {
    started.resolve()
    await new Promise<void>((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    )
    return { content: [] }
  })
  const controller = new AbortController()
  const call = f.connection.call(f.space.id, 'balance', {}, controller.signal)
  const result = expect(call).rejects.toThrow(t('higgsfield.unreachableError'))
  await started.promise
  controller.abort()
  await result
})

it('caps listing at ten seconds and tool calls at forty seconds', async () => {
  vi.useFakeTimers()
  const f = setup()
  await f.add()
  const wait = async (signal: AbortSignal): Promise<never> =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
  f.list.mockImplementation((_token, signal) => wait(signal))
  const listing = f.connection.list(f.space.id)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(await listing).toEqual([])
  f.remote.mockImplementation((_token, _name, _input, signal) => wait(signal))
  const call = expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.unreachableError')
  )
  await vi.advanceTimersByTimeAsync(40_000)
  await call
  expect(vi.getTimerCount()).toBe(0)
})

it('reuses a token refreshed by another caller after simultaneous 401 responses', async () => {
  const f = setup()
  await f.add()
  const both = Promise.withResolvers<void>()
  let rejected = 0
  f.remote.mockImplementation(async (token) => {
    if (token === 'fixture-access-0') {
      if (++rejected === 2) both.resolve()
      await both.promise
      throw { code: 401 }
    }
    return { content: [] }
  })
  await Promise.all([
    f.connection.call(f.space.id, 'balance', {}),
    f.connection.call(f.space.id, 'balance', {})
  ])
  expect(f.refreshes()).toBe(1)
  expect(f.remote).toHaveBeenCalledTimes(4)
})

it.each([400, 401])('persists signed out for refresh grant rejection %s', async (status) => {
  const f = setup({ expires: 60 })
  await f.add()
  f.rejectRefresh(status)
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.signedOutError')
  )
  expect(f.account()?.signedOut).toBe(true)
})

it('persists signed out for a malformed stored expiry', async () => {
  const f = setup()
  const id = await f.add()
  f.values.set(`molylab:higgsfield:${id}/expiresAt`, 'invalid')
  await expect(f.connection.call(f.space.id, 'balance', {})).rejects.toThrow(
    t('higgsfield.signedOutError')
  )
  expect(f.account()?.signedOut).toBe(true)
})

it('maps HTTP sign-in failures to the sign-in error', async () => {
  const f = setup()
  const original = f.fetchImpl.getMockImplementation()
  if (!original) throw new Error('Missing fixture fetch')
  f.fetchImpl.mockImplementation((input, init) =>
    String(input).endsWith('/register')
      ? Promise.resolve(new Response(null, { status: 503 }))
      : original(input, init)
  )
  await expect(f.connection.add()).rejects.toThrow(t('higgsfield.signInFailed'))
  expect(f.state.higgsfieldAccounts).toEqual([])
})

it('reuses a connection with the returned email when adding a new sign-in', async () => {
  const f = setup({ email: 'artist@example.test' })
  const id = await f.add()
  const createdAt = f.account()?.createdAt
  await f.connection.list(f.space.id)
  f.state.higgsfieldAccounts[0].signedOut = true
  f.values.clear()
  await f.connection.add()
  expect(f.state.higgsfieldAccounts).toEqual([
    { id, label: 'artist@example.test', signedOut: false, createdAt }
  ])
  expect(f.space.identity.higgsfieldAccountId).toBe(id)
  expect([...f.values.keys()].sort()).toEqual(
    ['accessToken', 'clientId', 'expiresAt', 'refreshToken'].map(
      (field) => `molylab:higgsfield:${id}/${field}`
    )
  )
  await f.connection.list(f.space.id)
  expect(f.list).toHaveBeenCalledTimes(2)
})

it('shares a pending sign-in across add and sign-in again requests', async () => {
  const f = setup({ callback: false })
  f.state.higgsfieldAccounts.push({
    id: 'existing',
    label: 'Higgsfield',
    signedOut: true,
    createdAt: ''
  })
  const first = f.connection.add()
  const second = f.connection.add()
  expect(second).toBe(first)
  const results = Promise.allSettled([first, second, f.connection.signInAgain('existing')])
  await f.opened.promise
  expect(f.openBrowser).toHaveBeenCalledTimes(1)
  f.connection.cancel()
  for (const result of await results) {
    expect(result).toMatchObject({
      status: 'rejected',
      reason: new Error(t('higgsfield.cancelled'))
    })
  }
  expect(http.closed).toBe(true)
  expect(f.values.size).toBe(0)
  expect(f.state.higgsfieldAccounts).toHaveLength(1)
})

it('reports a missing connection when removing or signing in again', async () => {
  const f = setup()
  await expect(f.connection.remove('missing')).rejects.toThrow(t('higgsfield.unknown'))
  await expect(f.connection.signInAgain('missing')).rejects.toThrow(t('higgsfield.unknown'))
  expect(f.openBrowser).not.toHaveBeenCalled()
})

it('enriches forwarded results without choosing a model or issuing another remote call', async () => {
  const f = setup()
  await f.add()
  const original = {
    isError: true,
    content: [
      { type: 'text' as const, text: 'Error starting generation: Requires basic plan or higher.' }
    ]
  }
  f.remote.mockResolvedValue(original)
  const input = { model: 'requested-model', prompt: 'A bird' }
  expect(await f.connection.call(f.space.id, 'generate_image', input)).toEqual({
    ...original,
    content: [...original.content, { type: 'text', text: t('higgsfield.modelUnavailable') }]
  })
  expect(f.remote).toHaveBeenCalledOnce()
  expect(f.remote).toHaveBeenCalledWith(
    expect.any(String),
    'generate_image',
    input,
    expect.any(AbortSignal)
  )
  expect(f.list).not.toHaveBeenCalled()
  expect(t('higgsfield.modelUnavailable')).not.toMatch(/account|switch|limit/i)
})

it('downloads a finished image through the injected fetch after forwarding jobs_wait', async () => {
  const { solidPng } = await import('../fixtures/png')
  const f = setup()
  await f.add()
  const original = {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({
          jobs: [
            {
              status: 'completed',
              type: 'image',
              result_url: 'https://cdn.higgsfield.ai/result.png'
            }
          ]
        })
      }
    ]
  }
  f.remote.mockResolvedValue(original)
  const bytes = solidPng(2, 2)
  f.fetchImpl.mockResolvedValue(new Response(new Uint8Array(bytes)))
  expect(await f.connection.call(f.space.id, 'jobs_wait', {})).toEqual({
    ...original,
    content: [
      ...original.content,
      { type: 'image', mimeType: 'image/png', data: bytes.toString('base64') }
    ]
  })
  expect(f.remote).toHaveBeenCalledOnce()
})

it.each([false, true])(
  'gives result downloads their own budget (caller signal: %s)',
  async (withSignal) => {
    vi.useFakeTimers()
    const f = setup()
    await f.add()
    const original = {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({
            jobs: [
              {
                status: 'completed',
                type: 'image',
                result_url: 'https://cdn.higgsfield.ai/result.png'
              }
            ]
          })
        }
      ]
    }
    f.remote.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 39_000))
      return original
    })
    const started = Promise.withResolvers<AbortSignal>()
    f.fetchImpl.mockImplementation(async (_input, init) => {
      if (!init?.signal) throw new Error('Missing download signal')
      started.resolve(init.signal)
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    })
    const caller = new AbortController()
    const pending = f.connection.call(
      f.space.id,
      'jobs_wait',
      {},
      withSignal ? caller.signal : undefined
    )
    await vi.advanceTimersByTimeAsync(39_000)
    const downloadSignal = await started.promise
    await vi.advanceTimersByTimeAsync(1_000)
    expect(downloadSignal.aborted).toBe(false)
    if (withSignal) caller.abort()
    else await vi.advanceTimersByTimeAsync(9_000)
    expect(await pending).toBe(original)
    expect(downloadSignal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  }
)
