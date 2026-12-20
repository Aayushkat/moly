import { mkdtemp, readFile, realpath, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir, userInfo } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import {
  claudeKeychainService,
  keychainClaudeCredentials,
  type ClaudeCredentials
} from '../../src/main/secrets/claude-credentials'
import {
  claudeSignInWorks,
  ClaudeUsageReader,
  fetchClaudeUsage,
  readClaudeAccessToken,
  readClaudeSignIn,
  type ClaudeSignIn
} from '../../src/main/limits/claude-usage'

const keychain = (
  read: Parameters<typeof keychainClaudeCredentials>[0]['read']
): ClaudeCredentials => keychainClaudeCredentials({ read, remove: vi.fn() })
const token = 'synthetic-test-token'
const target = { id: 'a', vendor: 'claude' as const, configDir: '/account' }
const usage = {
  five_hour: { utilization: 37.5, resets_at: '2026-11-08T14:00:00Z' },
  seven_day: { utilization: 12, resets_at: 1763000000 }
}
const renewSignIn = vi.fn(async () => {})
const EXPIRED = 1
const signIn = (accessToken: string, expiresAt = Date.UTC(2100, 0, 1)): ClaudeSignIn => ({
  accessToken,
  expiresAt
})
const authorization = (init: RequestInit | undefined): string | null =>
  new Headers(init?.headers).get('Authorization')
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  renewSignIn.mockClear()
})

it('reads the account Keychain service and default login', async () => {
  const read = vi.fn().mockResolvedValue(JSON.stringify({ claudeAiOauth: { accessToken: token } }))
  expect(await readClaudeAccessToken('/account', keychain(read))).toBe(token)
  expect(read).toHaveBeenCalledWith(
    claudeKeychainService('/account'),
    userInfo().username,
    undefined
  )
  await readClaudeAccessToken(null, keychain(read))
  expect(read).toHaveBeenLastCalledWith('Claude Code-credentials', userInfo().username, undefined)
  read.mockResolvedValue('invalid')
  expect(await readClaudeAccessToken(null, keychain(read))).toBeNull()
})

it('reads the freshest of the sign-in copies', async () => {
  const copy = (accessToken: string, expiresAt?: number): string =>
    JSON.stringify({ claudeAiOauth: { accessToken, expiresAt } })
  const copies = (...texts: string[]): ClaudeCredentials => ({
    read: async () => texts,
    remove: vi.fn()
  })
  expect(
    await readClaudeSignIn(
      '/account',
      copies(copy('stale-test-token', 1000), copy('fresh-test-token', 2000))
    )
  ).toEqual({ accessToken: 'fresh-test-token', expiresAt: 2000 })
  expect(await readClaudeSignIn(null, copies(copy(token)))).toEqual({
    accessToken: token,
    expiresAt: null
  })
})

it('never sends an expired token: the CLI renews it first and the read uses the renewed one', async () => {
  const readSignIn = vi.fn().mockResolvedValue(signIn('expired-test-token', EXPIRED))
  const renew = vi.fn(async () => {
    readSignIn.mockResolvedValue(signIn('renewed-test-token'))
  })
  const fetcher = vi.fn<typeof fetch>(async (_url, init) =>
    authorization(init) === 'Bearer renewed-test-token'
      ? Response.json(usage)
      : new Response('', { status: 401 })
  )
  const reader = new ClaudeUsageReader({
    appVersion: '1',
    renewSignIn: renew,
    readSignIn,
    fetchImpl: fetcher
  })
  const signal = new AbortController().signal
  expect(await reader.read(target, signal)).toMatchObject({ ok: true })
  expect(renew).toHaveBeenCalledExactlyOnceWith('/account', signal)
  expect(fetcher.mock.calls.map(([, init]) => authorization(init))).toEqual([
    'Bearer renewed-test-token'
  ])
})

it.each([
  ['leaves the copy expired', async () => {}, 1],
  [
    'fails to run',
    async () => {
      throw new Error('timed out')
    },
    2
  ]
])(
  'reports the sign-in expired, not rejected, when the renewal %s, and reads once it changes',
  async (_case, renewal, renewals) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const readSignIn = vi.fn().mockResolvedValue(signIn(token, EXPIRED))
    const renew = vi.fn(renewal)
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(usage))
    const reader = new ClaudeUsageReader({
      appVersion: '1',
      renewSignIn: renew,
      readSignIn,
      fetchImpl: fetcher
    })
    expect(await reader.read(target)).toMatchObject({
      kind: 'expired',
      message: 'Usage unavailable until this account next runs.'
    })
    expect(await reader.read(target)).toMatchObject({ kind: 'expired' })
    expect(renew).toHaveBeenCalledTimes(renewals)
    expect(fetcher).not.toHaveBeenCalled()
    readSignIn.mockResolvedValue(signIn('renewed-test-token'))
    expect(await reader.read(target)).toMatchObject({ ok: true })
    expect(renew).toHaveBeenCalledTimes(renewals)
  }
)

it('renews at most once in a read that starts with an expired token', async () => {
  const readSignIn = vi.fn().mockResolvedValue(signIn('expired-test-token', EXPIRED))
  const renew = vi.fn(async () => {
    readSignIn.mockResolvedValue(signIn('renewed-test-token'))
  })
  const fetcher = vi.fn<typeof fetch>(async () => new Response('', { status: 401 }))
  const reader = new ClaudeUsageReader({
    appVersion: '1',
    renewSignIn: renew,
    readSignIn,
    fetchImpl: fetcher
  })
  expect(await reader.read(target)).toMatchObject({ kind: 'unauthorized' })
  expect(renew).toHaveBeenCalledTimes(1)
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('maps both windows and sends the three honest headers', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(usage))
  expect(await fetchClaudeUsage(token, '1.2.3', fetcher)).toEqual({
    ok: true,
    fiveHour: { usedPct: 37.5, resetsAt: '2026-11-08T14:00:00.000Z' },
    weekly: { usedPct: 12, resetsAt: new Date(1763000000000).toISOString() }
  })
  expect(fetcher).toHaveBeenCalledWith(
    'https://api.anthropic.com/api/oauth/usage',
    expect.objectContaining({
      headers: {
        Authorization: `Bearer ${token}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'User-Agent': 'moly-lab/1.2.3'
      }
    })
  )
})

const scoped = (label: unknown, percent: unknown, kind = 'weekly_scoped'): object => ({
  kind,
  percent,
  resets_at: '2026-12-24T19:00:00+00:00',
  scope: { model: { display_name: label } }
})
const weeklyModels = async (body: object): Promise<unknown> => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body))
  const result = await fetchClaudeUsage(token, '1', fetcher)
  return result.ok ? result.weeklyModels : 'failed'
}

it('reads the Fable weekly row of a real usage answer', async () => {
  const body: unknown = JSON.parse(
    await readFile(join(__dirname, '../fixtures/claude-usage-weekly-scoped.json'), 'utf8')
  )
  expect(await weeklyModels(body as object)).toEqual([
    { family: 'fable', usedPct: 37, resetsAt: '2026-12-24T19:00:00.000Z' }
  ])
})

it('keeps the highest reading of each family from both sources', async () => {
  expect(
    await weeklyModels({
      seven_day_opus: { utilization: 40, resets_at: '2026-12-24T19:00:00Z' },
      seven_day_sonnet: { utilization: 5, resets_at: '2026-12-24T19:00:00Z' },
      limits: [scoped('Opus', 25), scoped('Sonnet 4.5', 60), scoped('Sonnet', 20)]
    })
  ).toEqual([
    { family: 'opus', usedPct: 40, resetsAt: '2026-12-24T19:00:00.000Z' },
    { family: 'sonnet', usedPct: 60, resetsAt: '2026-12-24T19:00:00.000Z' }
  ])
})

it('ignores rows and fields it does not know', async () => {
  expect(
    await weeklyModels({
      seven_day_cowork: { utilization: 90, resets_at: null },
      seven_day_opus: 'high',
      limits: [
        scoped('Opus', 90, 'weekly_all'),
        scoped('Mystery', 90),
        scoped('Opus and Sonnet', 90),
        scoped(null, 90),
        scoped('Haiku', 'lots'),
        'row',
        { kind: 'weekly_scoped' }
      ]
    })
  ).toBeUndefined()
})

it.each([1763000000, 1763000000000, '1763000000', '1763000000000'])(
  'normalizes reset %s and clamps percentages',
  async (reset) => {
    expect(
      await fetchClaudeUsage(
        token,
        '1',
        vi.fn().mockResolvedValue(
          Response.json({
            five_hour: { utilization: 150, resets_at: reset },
            seven_day: { utilization: -1, resets_at: reset }
          })
        )
      )
    ).toEqual({
      ok: true,
      fiveHour: { usedPct: 100, resetsAt: new Date(1763000000000).toISOString() },
      weekly: { usedPct: 0, resetsAt: new Date(1763000000000).toISOString() }
    })
  }
)

it.each([403, 400])('treats client refusal %s as final after one request', async (status) => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response('client not allowed', { status }))
  expect(await fetchClaudeUsage(token, '1', fetcher)).toMatchObject({
    ok: false,
    kind: 'refused',
    clientNotAllowed: true
  })
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it.each([
  ['120', 120000],
  ['999999', 86400000]
])('caps retry-after %s', async (value, expected) => {
  expect(
    await fetchClaudeUsage(
      token,
      '1',
      vi
        .fn()
        .mockResolvedValue(new Response('', { status: 429, headers: { 'retry-after': value } }))
    )
  ).toMatchObject({ kind: 'rate-limited', retryAfterMs: expected })
})

it('caches 401 per token and resumes with a new token', async () => {
  const readSignIn = vi.fn().mockResolvedValue(signIn(token))
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('', { status: 401 }))
    .mockResolvedValue(Response.json(usage))
  const reader = new ClaudeUsageReader({
    appVersion: '1',
    renewSignIn,
    readSignIn,
    fetchImpl: fetcher
  })
  expect(await reader.read(target)).toMatchObject({ kind: 'unauthorized' })
  expect(await reader.read(target)).toMatchObject({ kind: 'unauthorized' })
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(renewSignIn).toHaveBeenCalledTimes(1)
  readSignIn.mockResolvedValue(signIn('replacement-test-token'))
  expect(await reader.read(target)).toMatchObject({ ok: true })
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('has the CLI renew a rejected sign-in and reads with the renewed token', async () => {
  const readSignIn = vi.fn().mockResolvedValue(signIn('rejected-test-token'))
  const renew = vi.fn(async () => {
    readSignIn.mockResolvedValue(signIn('renewed-test-token'))
  })
  const fetcher = vi.fn<typeof fetch>(async (_url, init) =>
    authorization(init) === 'Bearer renewed-test-token'
      ? Response.json(usage)
      : new Response('', { status: 401 })
  )
  const reader = new ClaudeUsageReader({
    appVersion: '1',
    renewSignIn: renew,
    readSignIn,
    fetchImpl: fetcher
  })
  const signal = new AbortController().signal
  expect(await reader.read(target, signal)).toMatchObject({ ok: true })
  expect(renew).toHaveBeenCalledExactlyOnceWith('/account', signal)
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('tries the renewal again after it failed to run', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const renew = vi.fn().mockRejectedValueOnce(new Error('timed out')).mockResolvedValue(undefined)
  const fetcher = vi.fn<typeof fetch>(async () => new Response('', { status: 401 }))
  const reader = new ClaudeUsageReader({
    appVersion: '1',
    renewSignIn: renew,
    readSignIn: async () => signIn(token),
    fetchImpl: fetcher
  })
  expect(await reader.read(target)).toMatchObject({ kind: 'unauthorized' })
  expect(await reader.read(target)).toMatchObject({ kind: 'unauthorized' })
  expect(renew).toHaveBeenCalledTimes(2)
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(warn).toHaveBeenCalledWith(
    'Renewing a Claude sign-in for its usage read failed: timed out'
  )
})

it('reports no sign-in when the renewal leaves no token', async () => {
  const readSignIn = vi.fn().mockResolvedValue(signIn(token))
  const reader = new ClaudeUsageReader({
    appVersion: '1',
    renewSignIn: async () => {
      readSignIn.mockResolvedValue(null)
    },
    readSignIn,
    fetchImpl: vi.fn<typeof fetch>(async () => new Response('', { status: 401 }))
  })
  expect(await reader.read(target)).toMatchObject({ kind: 'no-token' })
})

it('never exposes a token from HTTP, transport or Keychain errors', async () => {
  for (const fetcher of [
    vi.fn().mockResolvedValue(new Response(token, { status: 500 })),
    vi.fn().mockRejectedValue(new Error(token))
  ]) {
    expect(JSON.stringify(await fetchClaudeUsage(token, '1', fetcher))).not.toContain(token)
  }
  const reader = new ClaudeUsageReader({
    appVersion: '1',
    renewSignIn,
    readSignIn: vi.fn().mockRejectedValue(new Error(token))
  })
  expect(JSON.stringify(await reader.read(target))).not.toContain(token)
})

it('falls back from the configured service to its realpath service', async () => {
  const root = await mkdtemp(join(tmpdir(), 'claude-usage-'))
  try {
    const alias = join(root, 'alias')
    await symlink(root, alias)
    const read = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(JSON.stringify({ claudeAiOauth: { accessToken: token } }))
    expect(await readClaudeAccessToken(alias, keychain(read))).toBe(token)
    expect(read.mock.calls.map(([service]) => service)).toEqual([
      claudeKeychainService(alias),
      claudeKeychainService(await realpath(root))
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('aborts a hung HTTP request after ten seconds and clears the timer', async () => {
  vi.useFakeTimers()
  const fetcher = vi.fn<typeof fetch>().mockImplementation(
    (_url, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new Error(token)), { once: true })
      })
  )
  const result = fetchClaudeUsage(token, '1', fetcher)
  await vi.advanceTimersByTimeAsync(10000)
  expect(await result).toMatchObject({ kind: 'error' })
  expect(vi.getTimerCount()).toBe(0)
})

it('represents missing and malformed windows as unavailable', async () => {
  expect(
    await fetchClaudeUsage(
      token,
      '1',
      vi.fn().mockResolvedValue(
        Response.json({
          five_hour: { utilization: 42, resets_at: 'invalid' }
        })
      )
    )
  ).toEqual({ ok: true, fiveHour: null, weekly: null })
  const fetcher = vi.fn<typeof fetch>()
  expect(
    await new ClaudeUsageReader({
      appVersion: '1',
      renewSignIn,
      readSignIn: vi.fn().mockResolvedValue(null),
      fetchImpl: fetcher
    }).read(target)
  ).toMatchObject({ kind: 'no-token' })
  expect(fetcher).not.toHaveBeenCalled()
})

it('preserves an idle window without a reset time', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ five_hour: { utilization: 0, resets_at: null } }))
  expect(await fetchClaudeUsage(token, '1', fetcher)).toEqual({
    ok: true,
    fiveHour: { usedPct: 0, resetsAt: null },
    weekly: null
  })
})

it('aborts an active usage request and releases its deadline', async () => {
  vi.useFakeTimers()
  const controller = new AbortController()
  const started = Promise.withResolvers<void>()
  const fetcher = vi.fn<typeof fetch>(
    (_url, options) =>
      new Promise((_resolve, reject) => {
        const signal = options?.signal
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
        started.resolve()
      })
  )
  const reader = new ClaudeUsageReader({
    appVersion: '1',
    renewSignIn,
    readSignIn: async () => signIn(token),
    fetchImpl: fetcher
  })
  const reading = reader.read(target, controller.signal)
  await started.promise
  controller.abort()
  expect(await reading).toMatchObject({ ok: false })
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

it('cancels the token read without fetching', async () => {
  const controller = new AbortController()
  const readSignIn = vi.fn<typeof readClaudeSignIn>(
    (_dir, _read, signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
  )
  const fetcher = vi.fn<typeof fetch>()
  const reader = new ClaudeUsageReader({
    appVersion: '1',
    renewSignIn,
    readSignIn,
    fetchImpl: fetcher
  })
  const reading = reader.read(target, controller.signal)
  controller.abort()
  expect(await reading).toMatchObject({ ok: false })
  expect(readSignIn).toHaveBeenCalledWith(target.configDir, undefined, controller.signal)
  expect(fetcher).not.toHaveBeenCalled()
})

it.each([
  ['missing', [], false],
  ['expired', [{ accessToken: token, expiresAt: EXPIRED }], false],
  ['freshest', [signIn('old-test-token', EXPIRED), signIn(token)], true],
  ['without expiry', [{ accessToken: token }], true]
])('checks the %s sign-in before probing usage', async (_case, copies, works) => {
  const source: ClaudeCredentials = {
    read: vi.fn(async () => copies.map((claudeAiOauth) => JSON.stringify({ claudeAiOauth }))),
    remove: vi.fn()
  }
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(usage))
  const signal = new AbortController().signal
  expect(await claudeSignInWorks('/account', '1', signal, source, fetcher)).toBe(works)
  expect(source.read).toHaveBeenCalledWith('/account', signal)
  expect(fetcher).toHaveBeenCalledTimes(works ? 1 : 0)
  if (works) expect(authorization(fetcher.mock.calls[0][1])).toBe(`Bearer ${token}`)
})

it.each([
  [200, '', true],
  [401, '', false],
  [401, 'unsupported client', false],
  [403, 'client not allowed', true],
  [429, '', true],
  [500, '', true]
])('only usage rejection disproves a current login: %s %s', async (status, body, works) => {
  const source: ClaudeCredentials = {
    read: async () => [JSON.stringify({ claudeAiOauth: signIn(token) })],
    remove: vi.fn()
  }
  expect(
    await claudeSignInWorks(
      null,
      '1',
      new AbortController().signal,
      source,
      vi.fn<typeof fetch>(async () => new Response(body, { status }))
    )
  ).toBe(works)
})

it('leaves the resend to decide when the usage probe cannot reach the service', async () => {
  const source: ClaudeCredentials = {
    read: async () => [JSON.stringify({ claudeAiOauth: signIn(token) })],
    remove: vi.fn()
  }
  expect(
    await claudeSignInWorks(
      null,
      '1',
      new AbortController().signal,
      source,
      vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'))
    )
  ).toBe(true)
})
