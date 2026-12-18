import type { MediaFailure } from '../../shared/higgsfield'

export class DownloadRefused extends Error {
  constructor(readonly failure: MediaFailure) {
    super(failure)
  }
}

// A result file's bytes with no redirect, a deadline, and a size cap checked before and while the
// body streams. The deadline covers the whole read, so it holds while the caller consumes chunks.
export async function* boundedDownload(
  url: string,
  limit: { bytes: number; timeoutMs: number },
  fetchImpl: typeof fetch,
  signal: AbortSignal
): AsyncGenerator<Uint8Array> {
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), limit.timeoutMs)
  try {
    const response = await fetchImpl(url, {
      redirect: 'manual',
      signal: AbortSignal.any([signal, timeout.signal])
    })
    const redirected =
      response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)
    const tooLarge = Number(response.headers.get('Content-Length')) > limit.bytes
    if (redirected || !response.ok || tooLarge) {
      await response.body?.cancel()
      throw new DownloadRefused(redirected ? 'refused' : tooLarge ? 'tooLarge' : 'failed')
    }
    let size = 0
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength
      if (size > limit.bytes) throw new DownloadRefused('tooLarge')
      yield chunk
    }
  } finally {
    clearTimeout(timer)
  }
}
