import { expect, it } from 'vitest'
import { FakeHiggsfield } from '../fixtures/higgsfield-server'
import { remoteClient } from '../../src/main/higgsfield/remote'
import { authorizeUrl, createProof } from '../../src/main/higgsfield/oauth'
import { discover, jsonRequest, tokens } from '../../src/main/higgsfield/sign-in'
import { HIGGSFIELD_URL } from '../../src/shared/higgsfield'

it('uses the MCP SDK with bearer authentication and preserves remote schemas and results', async () => {
  const fake = new FakeHiggsfield()
  const signal = new AbortController().signal
  try {
    const metadata = await discover(fake.fetch, signal)
    const proof = createProof()
    await jsonRequest(fake.fetch, metadata.registration_endpoint, signal, {
      redirect_uris: ['http://127.0.0.1:1234/callback'],
      token_endpoint_auth_method: 'none'
    })
    await fake.fetch(
      authorizeUrl(
        metadata.authorization_endpoint,
        'fixture-client',
        'http://127.0.0.1:1234/callback',
        proof
      )
    )
    const credentials = tokens(
      await jsonRequest(
        fake.fetch,
        metadata.token_endpoint,
        signal,
        new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: 'fixture-client',
          code: 'fixture-code',
          code_verifier: proof.verifier,
          resource: HIGGSFIELD_URL
        })
      ),
      'fixture-client',
      0
    )
    const remote = remoteClient(fake.fetch)
    const tools = await remote.list(credentials.accessToken, signal)
    expect(tools.find(({ name }) => name === 'generate_image')?.inputSchema).toMatchObject({
      type: 'object',
      properties: { prompt: { type: 'string', minLength: 2 } },
      required: ['prompt']
    })
    expect(
      await remote.call(credentials.accessToken, 'generate_image', { prompt: 'hello' }, signal)
    ).toEqual({ content: [{ type: 'text', text: 'hello' }], structuredContent: { id: 'image-1' } })
    expect(fake.generations).toBe(1)
    await expect(
      remote.call('invalid-fixture-token', 'generate_image', {}, signal)
    ).rejects.toMatchObject({ code: 401 })
  } finally {
    await fake.close()
  }
})
