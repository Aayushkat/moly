import { t } from '../../renderer/src/strings/t'
import { withDeadline } from '../deadline'

const MIB = 1024 * 1024

export const SOURCE_FETCH = {
  timeoutMs: 5_000,
  maxBytes: 8 * MIB,
  cacheBytes: 32 * MIB,
  concurrent: 4
} as const

type Cached = { text: string; bytes: number; etag: string | null }

export interface SourceFetch {
  fetchText(url: string): Promise<string>
  clear(): void
}

export function tooLarge(url: string): Error {
  return new Error(t('frontend.sourceTooLarge', { url, max: SOURCE_FETCH.maxBytes / MIB }))
}

async function readCapped(response: Response, url: string): Promise<Buffer> {
  if (Number(response.headers.get('content-length')) > SOURCE_FETCH.maxBytes) throw tooLarge(url)
  const chunks: Uint8Array[] = []
  let size = 0
  if (response.body) {
    for await (const chunk of response.body) {
      size += chunk.byteLength
      if (size > SOURCE_FETCH.maxBytes) throw tooLarge(url)
      chunks.push(chunk)
    }
  }
  return Buffer.concat(chunks, size)
}

// Page data names the URLs, so only the preview's own origin is ever fetched. A cached text is
// reused only while the server confirms its ETag, because a hot reload changes a module's text
// under the same URL. clear() starts a new generation: work from an older one is aborted or
// rejected and never reaches the cache.
export function createSourceFetch(
  pageOrigin: () => string | null,
  fetchImpl: typeof fetch = fetch
): SourceFetch {
  // Insertion order is recency: a hit moves to the end, eviction takes from the front.
  const cache = new Map<string, Cached>()
  const pending = new Map<string, Promise<string>>()
  const active = new Set<AbortController>()
  const waiting: { resolve: () => void; reject: (error: Error) => void }[] = []
  let cachedBytes = 0
  let running = 0
  let generation = 0

  const stale = (): Error => new Error(t('frontend.sourceStale'))

  const checkOrigin = (url: string): void => {
    const origin = pageOrigin()
    if (origin === null) throw new Error(t('frontend.noPreview'))
    const parsed = URL.parse(url)
    if (parsed === null || !/^https?:$/.test(parsed.protocol) || parsed.origin !== origin)
      throw new Error(t('frontend.sourceOtherOrigin'))
  }

  const remember = (url: string, entry: Cached): void => {
    cachedBytes -= cache.get(url)?.bytes ?? 0
    cache.delete(url)
    if (entry.etag === null) return
    cache.set(url, entry)
    cachedBytes += entry.bytes
    for (const [key, entry] of cache) {
      if (cachedBytes <= SOURCE_FETCH.cacheBytes) break
      cache.delete(key)
      cachedBytes -= entry.bytes
    }
  }

  // A finishing fetch hands its slot straight to the next waiter.
  const acquire = (): Promise<void> => {
    if (running < SOURCE_FETCH.concurrent) {
      running++
      return Promise.resolve()
    }
    return new Promise((resolve, reject) => waiting.push({ resolve, reject }))
  }

  const release = (): void => {
    const next = waiting.shift()
    if (next) next.resolve()
    else running--
  }

  const download = async (url: string, known: Cached | undefined): Promise<Cached> => {
    const controller = new AbortController()
    active.add(controller)
    const work = (async () => {
      const response = await fetchImpl(url, {
        redirect: 'error',
        signal: controller.signal,
        headers: known?.etag ? { 'If-None-Match': known.etag } : {}
      }).catch((error: unknown) => {
        throw new Error(t('frontend.sourceUnreachable', { url }), { cause: error })
      })
      if (known?.etag && response.status === 304) return known
      if (!response.ok)
        throw new Error(t('frontend.sourceStatus', { url, status: response.status }))
      const body = await readCapped(response, url)
      return {
        text: body.toString('utf8'),
        bytes: body.byteLength,
        etag: response.headers.get('etag')
      }
    })()
    try {
      return await withDeadline(
        work,
        SOURCE_FETCH.timeoutMs,
        t('frontend.sourceTimeout', { url, seconds: SOURCE_FETCH.timeoutMs / 1000 }),
        controller.signal
      )
    } finally {
      active.delete(controller)
      controller.abort()
    }
  }

  const load = async (url: string): Promise<string> => {
    const born = generation
    await acquire()
    try {
      if (born !== generation) throw stale()
      checkOrigin(url)
      const entry = await download(url, cache.get(url))
      if (born !== generation) throw stale()
      remember(url, entry)
      return entry.text
    } finally {
      release()
    }
  }

  return {
    async fetchText(url) {
      checkOrigin(url)
      const shared = pending.get(url)
      if (shared) return shared
      const loading = load(url).finally(() => {
        if (pending.get(url) === loading) pending.delete(url)
      })
      pending.set(url, loading)
      return loading
    },
    clear() {
      generation++
      for (const controller of active) controller.abort(stale())
      for (const waiter of waiting.splice(0)) waiter.reject(stale())
      pending.clear()
      cache.clear()
      cachedBytes = 0
    }
  }
}
