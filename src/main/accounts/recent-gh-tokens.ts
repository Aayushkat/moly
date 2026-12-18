type ReadToken = (ghConfigDir: string, login: string) => Promise<string | null>

// Every git step of a task reads the account's token, and each read starts a gh process.
export const TOKEN_FRESH_MS = 30_000

// Reuses a token read in the last TOKEN_FRESH_MS, so an account signed out outside Moly keeps its
// token that long. A read that found no token or failed is not kept, so an account signed in since
// is seen at once.
export function recentGhTokens(read: ReadToken): ReadToken {
  const kept = new Map<string, { token: Promise<string | null>; at: number }>()
  return (ghConfigDir, login) => {
    const key = JSON.stringify([ghConfigDir, login])
    const hit = kept.get(key)
    if (hit && Date.now() - hit.at < TOKEN_FRESH_MS) return hit.token
    const entry = { token: read(ghConfigDir, login), at: Date.now() }
    kept.set(key, entry)
    const drop = (): void => {
      if (kept.get(key) === entry) kept.delete(key)
    }
    entry.token.then((token) => {
      if (token === null) drop()
    }, drop)
    return entry.token
  }
}
