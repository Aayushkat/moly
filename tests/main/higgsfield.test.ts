import { expect, it } from 'vitest'
import { isHiggsfieldServer, higgsfieldTools } from '../../src/shared/higgsfield'
import {
  authorizeUrl,
  createProof,
  matchesState,
  shouldRefresh
} from '../../src/main/higgsfield/oauth'

it('recognises only HTTPS Higgsfield hosts, regardless of path', () => {
  const server = { id: 'h', name: 'h', transport: 'http' as const }
  for (const url of ['https://mcp.higgsfield.ai/mcp', 'https://mcp.higgsfield.ai/other'])
    expect(isHiggsfieldServer({ ...server, url })).toBe(true)
  for (const url of [
    'http://mcp.higgsfield.ai/mcp',
    'https://mcp.higgsfield.ai.evil/mcp',
    'invalid'
  ])
    expect(isHiggsfieldServer({ ...server, url })).toBe(false)
})

it('allows only generation tools', () => {
  expect(higgsfieldTools).toEqual([
    'models_explore',
    'generate_image',
    'generate_video',
    'generate_audio',
    'jobs_wait',
    'show_generation_by_ids',
    'balance'
  ])
})

it('generates unique PKCE proofs and checks the complete state', () => {
  const proof = createProof()
  expect(proof.verifier).toMatch(/^[\w-]{43}$/)
  expect(proof.challenge).toHaveLength(43)
  expect(createProof()).not.toEqual(proof)
  expect(matchesState(proof.state, proof.state)).toBe(true)
  expect(matchesState(proof.state, '')).toBe(false)
  expect(matchesState(proof.state, 'x'.repeat(proof.state.length))).toBe(false)
})

it('builds a public-client authorization request with S256, scope and resource', () => {
  const url = new URL(
    authorizeUrl(
      'https://example.test/authorize',
      'client',
      'http://127.0.0.1:123/callback',
      createProof()
    )
  )
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    client_id: 'client',
    response_type: 'code',
    code_challenge_method: 'S256',
    scope: 'openid email offline_access',
    resource: 'https://mcp.higgsfield.ai/mcp',
    redirect_uri: 'http://127.0.0.1:123/callback'
  })
})

it('refreshes at the 60 second boundary', () => {
  expect(shouldRefresh(61_001, 1000)).toBe(false)
  expect(shouldRefresh(61_000, 1000)).toBe(true)
  expect(shouldRefresh(0, 1000)).toBe(true)
})

it('accepts only connection ids, never credentials, across the Higgsfield IPC boundary', async () => {
  const { parsePayload } = await import('../../src/main/ipc-payload')
  for (const method of [
    'higgsfieldStatus',
    'signInHiggsfieldAgain',
    'removeHiggsfieldAccount'
  ] as const) {
    expect(parsePayload(method, ['connection'])).toEqual(['connection'])
    expect(() => parsePayload(method, [{ accessToken: 'fixture' }])).toThrow()
    expect(() => parsePayload(method, ['connection', 'extra'])).toThrow()
  }
  for (const method of ['addHiggsfieldAccount', 'cancelHiggsfieldSignIn'] as const) {
    expect(parsePayload(method, [])).toEqual([])
    expect(() => parsePayload(method, [{ accessToken: 'fixture' }])).toThrow()
  }
})

it('accepts only a Higgsfield result to load across the IPC boundary', async () => {
  const { parsePayload } = await import('../../src/main/ipc-payload')
  const media = { kind: 'video', url: 'https://cdn.higgsfield.ai/clip.mp4' }
  expect(parsePayload('loadMedia', ['session', media])).toEqual(['session', media])
  for (const other of [
    { ...media, url: 'https://foreign.test/clip.mp4' },
    { ...media, url: 'file:///etc/passwd' },
    { ...media, kind: 'file' },
    { ...media, path: '/tmp' }
  ])
    expect(() => parsePayload('loadMedia', ['session', other])).toThrow()
  expect(() => parsePayload('loadMedia', ['', media])).toThrow()
})

it('uses reactive refresh when expires_in is omitted', async () => {
  const { tokens } = await import('../../src/main/higgsfield/sign-in')
  expect(
    tokens({ access_token: 'access', refresh_token: 'refresh', token_type: 'Bearer' }, 'client', 0)
      .expiresAt
  ).toBe(Number.MAX_SAFE_INTEGER)
})
