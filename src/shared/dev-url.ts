export function findDevServerUrl(text: string): string | null {
  const candidates =
    text.match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d+[^\s<>"'`]*/gi) ?? []
  for (const candidate of candidates) {
    const value = candidate.replace(/[.,;:!?)}\]]+$/, '')
    try {
      const url = new URL(value)
      if (!['localhost', '127.0.0.1', '0.0.0.0', '[::1]'].includes(url.hostname)) continue
      return value.replace('://0.0.0.0:', '://localhost:')
    } catch {
      continue
    }
  }
  return null
}
