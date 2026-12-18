import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { z } from 'zod'
import { HIGGSFIELD_URL } from '../../src/shared/higgsfield'
import { solidPng } from './png'

const MEDIA_DIR = resolve('tests/fixtures/media')
const CDN_FILES: Record<string, { type: string; bytes: () => Buffer }> = {
  '/result.png': { type: 'image/png', bytes: () => solidPng(2, 2) },
  '/clip.mp4': { type: 'video/mp4', bytes: () => readFileSync(join(MEDIA_DIR, 'clip.mp4')) },
  '/voice.mp3': { type: 'audio/mpeg', bytes: () => readFileSync(join(MEDIA_DIR, 'voice.mp3')) }
}

// jobs_wait finishes an image, a video, an audio clip and a video whose file is gone.
export const FINISHED_JOBS = [
  { status: 'completed', type: 'image', result_url: 'https://cdn.higgsfield.ai/result.png' },
  { status: 'completed', type: 'video', result_url: 'https://cdn.higgsfield.ai/clip.mp4' },
  { status: 'completed', type: 'audio', result_url: 'https://cdn.higgsfield.ai/voice.mp3' },
  { status: 'completed', type: 'video', result_url: 'https://cdn.higgsfield.ai/missing.mp4' }
]

export class FakeHiggsfield {
  refreshes = 0
  generations = 0
  private challenge = ''
  private redirect = ''
  private token = ''
  private refreshToken = ''
  private clients = new Set<McpServer>()

  readonly fetch: typeof fetch = async (input, init) => this.handle(new Request(input, init))

  revokeAccessToken(): void {
    this.token = ''
  }

  revokeRefreshToken(): void {
    this.refreshToken = ''
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (url.hostname === 'cdn.higgsfield.ai') {
      const file = CDN_FILES[url.pathname]
      return file
        ? new Response(new Uint8Array(file.bytes()), { headers: { 'Content-Type': file.type } })
        : new Response(null, { status: 404 })
    }
    if (url.pathname === '/resource')
      return Response.json({
        resource: HIGGSFIELD_URL,
        authorization_servers: ['https://mcp.higgsfield.ai']
      })
    if (url.pathname === '/.well-known/oauth-authorization-server')
      return Response.json({
        authorization_endpoint: 'https://mcp.higgsfield.ai/authorize',
        token_endpoint: 'https://mcp.higgsfield.ai/token',
        registration_endpoint: 'https://mcp.higgsfield.ai/register',
        code_challenge_methods_supported: ['S256']
      })
    if (url.pathname === '/register') {
      const body = z
        .object({
          redirect_uris: z.array(z.string()),
          token_endpoint_auth_method: z.literal('none')
        })
        .parse(await request.json())
      this.redirect = body.redirect_uris[0]
      return Response.json({ client_id: 'fixture-client' })
    }
    if (url.pathname === '/authorize') {
      if (
        url.searchParams.get('redirect_uri') !== this.redirect ||
        url.searchParams.get('code_challenge_method') !== 'S256'
      )
        return new Response(null, { status: 400 })
      this.challenge = url.searchParams.get('code_challenge') ?? ''
      const callback = new URL(this.redirect)
      callback.search = new URLSearchParams({
        code: 'fixture-code',
        state: url.searchParams.get('state') ?? ''
      }).toString()
      return Response.redirect(callback, 302)
    }
    if (url.pathname === '/token') {
      const body = new URLSearchParams(await request.text())
      if (body.get('resource') !== HIGGSFIELD_URL || body.get('client_id') !== 'fixture-client')
        return new Response(null, { status: 400 })
      if (body.get('grant_type') === 'authorization_code') {
        if (
          body.get('code') !== 'fixture-code' ||
          createHash('sha256')
            .update(body.get('code_verifier') ?? '')
            .digest('base64url') !== this.challenge
        )
          return new Response(null, { status: 400 })
      } else {
        if (body.get('refresh_token') !== this.refreshToken)
          return new Response(null, { status: 400 })
        this.refreshes++
      }
      this.token = `fixture-access-${this.refreshes}`
      this.refreshToken = `fixture-refresh-${this.refreshes}`
      return Response.json({
        access_token: this.token,
        refresh_token: this.refreshToken,
        token_type: 'Bearer',
        expires_in: 120
      })
    }
    if (url.pathname !== '/mcp') return new Response(null, { status: 404 })
    if (!this.token || request.headers.get('authorization') !== `Bearer ${this.token}`)
      return new Response(null, {
        status: 401,
        headers: {
          'WWW-Authenticate': 'Bearer resource_metadata="https://mcp.higgsfield.ai/resource"'
        }
      })
    if (request.method !== 'POST') return new Response(null, { status: 405 })
    const server = new McpServer({ name: 'fixture', version: '1' })
    server.registerTool(
      'generate_image',
      { inputSchema: { prompt: z.string().min(2) } },
      async ({ prompt }) => {
        if (prompt === 'PLAN_REFUSAL')
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: 'Error starting generation: Requires basic plan or higher.'
              }
            ]
          }
        this.generations++
        return {
          content: [{ type: 'text', text: prompt }],
          structuredContent: { id: `image-${this.generations}` }
        }
      }
    )
    // jobs_wait carries its jobs only in structuredContent, show_generation_by_ids only as text.
    server.registerTool('jobs_wait', { inputSchema: {} }, async () => ({
      content: [{ type: 'text' as const, text: `${FINISHED_JOBS.length} jobs finished` }],
      structuredContent: { jobs: FINISHED_JOBS }
    }))
    server.registerTool('show_generation_by_ids', { inputSchema: {} }, async () => ({
      content: [{ type: 'text' as const, text: JSON.stringify({ jobs: FINISHED_JOBS }) }]
    }))
    server.registerTool('ads_studio', { inputSchema: {} }, async () => ({ content: [] }))
    this.clients.add(server)
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    })
    try {
      await server.connect(transport)
      return await transport.handleRequest(request)
    } finally {
      await server.close()
      this.clients.delete(server)
    }
  }

  async close(): Promise<void> {
    await Promise.all([...this.clients].map((client) => client.close()))
  }
}
