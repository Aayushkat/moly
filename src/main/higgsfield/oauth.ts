import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { HIGGSFIELD_URL } from '../../shared/higgsfield'

export const HIGGSFIELD_SCOPE = 'openid email offline_access'
export interface Proof {
  verifier: string
  challenge: string
  state: string
}

export function createProof(): Proof {
  const verifier = randomBytes(32).toString('base64url')
  return {
    verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
    state: randomBytes(32).toString('base64url')
  }
}

export function matchesState(expected: string, received: string): boolean {
  const a = Buffer.from(expected)
  const b = Buffer.from(received)
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b)
}

export function authorizeUrl(
  endpoint: string,
  clientId: string,
  redirect: string,
  proof: Proof
): string {
  const url = new URL(endpoint)
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect,
    response_type: 'code',
    code_challenge: proof.challenge,
    code_challenge_method: 'S256',
    state: proof.state,
    scope: HIGGSFIELD_SCOPE,
    resource: HIGGSFIELD_URL
  }).toString()
  return url.href
}

export function shouldRefresh(expiresAt: number, now: number): boolean {
  return expiresAt <= now + 60_000
}
