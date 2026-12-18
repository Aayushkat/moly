import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { admitPreviewUpgrade } from '../../src/main/preview/cdp/loopback-guard'
import { PreviewTokens } from '../../src/main/preview/cdp/preview-tokens'

const request = (sessionId: string, token: string): IncomingMessage =>
  ({
    url: `/previews/${sessionId}/cdp`,
    headers: { host: '127.0.0.1:1234', authorization: `Bearer ${token}` }
  }) as IncomingMessage

describe('session browser admission', () => {
  it('authorizes only the token owner, including among sessions sharing a task', () => {
    const tokens = new PreviewTokens()
    const first = tokens.issue('one')
    const second = tokens.issue('two')
    expect(admitPreviewUpgrade(request('one', first), 1234, tokens)).toMatchObject({
      sessionId: 'one'
    })
    expect(admitPreviewUpgrade(request('two', second), 1234, tokens)).toMatchObject({
      sessionId: 'two'
    })
    expect(admitPreviewUpgrade(request('two', first), 1234, tokens)).toEqual({ status: 403 })
    expect(admitPreviewUpgrade(request('one', second), 1234, tokens)).toEqual({ status: 403 })
    expect(admitPreviewUpgrade(request('task', first), 1234, tokens)).toEqual({ status: 403 })
  })
  it('revokes removed or archived sessions even before they opened a browser', () => {
    const tokens = new PreviewTokens()
    const first = tokens.issue('one')
    const second = tokens.issue('two')
    const identity = tokens.lookup(first)
    tokens.reconcile(new Set(['two']))
    expect(identity?.signal.aborted).toBe(true)
    expect(admitPreviewUpgrade(request('one', first), 1234, tokens)).toEqual({ status: 403 })
    expect(admitPreviewUpgrade(request('two', second), 1234, tokens)).toMatchObject({
      sessionId: 'two'
    })
  })
})
