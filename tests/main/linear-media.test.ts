import { afterEach, expect, it, vi } from 'vitest'
import {
  MAX_IMAGE_BYTES,
  MAX_READ_IMAGE_BYTES,
  MAX_READ_IMAGES,
  fetchLinearImage,
  issueMedia,
  keepWithinBudget
} from '../../src/main/linear/media'
import { t } from '../../src/renderer/src/strings/t'
import { solidPng } from '../fixtures/png'

const KEY = 'lin_api_test-1'
const IMAGE = 'https://uploads.linear.app/w/a/shot.png'
const signal = new AbortController().signal

afterEach(() => {
  vi.restoreAllMocks()
})

function serving(
  body: Uint8Array | string | ReadableStream<Uint8Array> | null,
  init: ResponseInit = {}
): typeof fetch {
  const sent = body instanceof Uint8Array ? new Uint8Array(body) : body
  return vi.fn<typeof fetch>().mockImplementation(async () => new Response(sent, init))
}

async function failure(work: Promise<unknown>): Promise<string> {
  try {
    await work
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected a failure')
}

it('pins the caps', () => {
  expect(MAX_IMAGE_BYTES).toBe(3_750_000)
  expect(MAX_READ_IMAGES).toBe(5)
  expect(MAX_READ_IMAGE_BYTES).toBe(5_000_000)
})

it('issueMedia lists markdown images and other upload links in order, skips other hosts and dedupes', () => {
  const markdown = [
    'Steps ![first](https://uploads.linear.app/w/a/1.png) then',
    '[log.txt](https://uploads.linear.app/w/b/log.txt "log") and ![elsewhere](https://example.com/x.png)',
    '![again](https://uploads.linear.app/w/a/1.png) [plain](http://uploads.linear.app/w/c/2.png)',
    '![second](https://uploads.linear.app/w/d/2.jpg) [site](https://linear.app/w/issue/A-1)',
    '![a [b] c](https://uploads.linear.app/w/e/3.png)',
    '[![linked.png](https://uploads.linear.app/w/f/4.png)](https://uploads.linear.app/w/g/5.pdf)'
  ].join('\n')
  expect(issueMedia(markdown)).toEqual({
    images: [
      { name: 'first', url: 'https://uploads.linear.app/w/a/1.png' },
      { name: 'second', url: 'https://uploads.linear.app/w/d/2.jpg' },
      { name: 'a [b] c', url: 'https://uploads.linear.app/w/e/3.png' },
      { name: 'linked.png', url: 'https://uploads.linear.app/w/f/4.png' }
    ],
    files: [
      { name: 'log.txt', url: 'https://uploads.linear.app/w/b/log.txt' },
      {
        name: '![linked.png](https://uploads.linear.app/w/f/4.png)',
        url: 'https://uploads.linear.app/w/g/5.pdf'
      }
    ]
  })
})

it('fetchLinearImage sends the key to uploads.linear.app only, with redirect error', async () => {
  const png = solidPng(2, 2)
  const fetchImpl = serving(png, { headers: { 'Content-Type': 'image/png' } })
  const image = await fetchLinearImage(KEY, IMAGE, { signal, fetchImpl })
  expect(image).toEqual({ data: png.toString('base64'), mimeType: 'image/png' })
  const [url, init] = vi.mocked(fetchImpl).mock.calls[0]
  expect(url).toBe(IMAGE)
  expect(init).toMatchObject({ redirect: 'error', signal, headers: { Authorization: KEY } })
})

it('a redirect reply gives imageFailed and no second request', async () => {
  const fetchImpl = serving(null, { status: 302, headers: { Location: 'https://example.com/x' } })
  expect(await failure(fetchLinearImage(KEY, IMAGE, { signal, fetchImpl }))).toBe(
    t('linear.tools.imageFailed')
  )
  expect(fetchImpl).toHaveBeenCalledTimes(1)
})

it('it refuses http, another host and a URL with a user before any request', async () => {
  const fetchImpl = serving(solidPng(1, 1))
  for (const url of [
    'http://uploads.linear.app/w/a.png',
    'https://example.com/a.png',
    'https://uploads.linear.app.example.com/a.png',
    'https://me@uploads.linear.app/a.png',
    'not a url'
  ])
    expect(await failure(fetchLinearImage(KEY, url, { signal, fetchImpl }))).toBe(
      t('linear.tools.imageUrl')
    )
  expect(fetchImpl).not.toHaveBeenCalled()
})

it('the type comes from the leading bytes: a PNG served as application/octet-stream is shown, and text served as image/png gives imageNotImage', async () => {
  const octet = serving(solidPng(1, 1), { headers: { 'Content-Type': 'application/octet-stream' } })
  expect((await fetchLinearImage(KEY, IMAGE, { signal, fetchImpl: octet })).mimeType).toBe(
    'image/png'
  )
  const text = serving('<html>hello</html>', { headers: { 'Content-Type': 'image/png' } })
  expect(await failure(fetchLinearImage(KEY, IMAGE, { signal, fetchImpl: text }))).toBe(
    t('linear.tools.imageNotImage')
  )
})

it('it refuses a Content-Length over the cap, and stops reading a body that exceeds the cap without one', async () => {
  const declared = serving(solidPng(1, 1), {
    headers: { 'Content-Length': String(MAX_IMAGE_BYTES + 1) }
  })
  expect(await failure(fetchLinearImage(KEY, IMAGE, { signal, fetchImpl: declared }))).toBe(
    t('linear.tools.imageTooLarge')
  )

  let pulled = 0
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1
      controller.enqueue(new Uint8Array(1_000_000))
    }
  })
  expect(await failure(fetchLinearImage(KEY, IMAGE, { signal, fetchImpl: serving(endless) }))).toBe(
    t('linear.tools.imageTooLarge')
  )
  expect(pulled).toBeLessThanOrEqual(5)
})

it('a Content-Length under the cap does not stop counting: a longer body is refused at the cap', async () => {
  const lying = serving(new Uint8Array(MAX_IMAGE_BYTES + 1), {
    headers: { 'Content-Length': '10' }
  })
  expect(await failure(fetchLinearImage(KEY, IMAGE, { signal, fetchImpl: lying }))).toBe(
    t('linear.tools.imageTooLarge')
  )
})

it('a failed request or status gives imageFailed', async () => {
  const refused = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'))
  expect(await failure(fetchLinearImage(KEY, IMAGE, { signal, fetchImpl: refused }))).toBe(
    t('linear.tools.imageFailed')
  )
  const missing = serving('gone', { status: 404 })
  expect(await failure(fetchLinearImage(KEY, IMAGE, { signal, fetchImpl: missing }))).toBe(
    t('linear.tools.imageFailed')
  )
})

it('an aborted signal gives imageFailed', async () => {
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(
    (_url, init) =>
      new Promise((_, reject) => {
        if (init?.signal?.aborted) reject(init.signal.reason)
        else
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
      })
  )
  const deadline = new AbortController()
  const result = failure(fetchLinearImage(KEY, IMAGE, { signal: deadline.signal, fetchImpl }))
  deadline.abort()
  expect(await result).toBe(t('linear.tools.imageFailed'))
})

it('keepWithinBudget keeps images in reading order while the total fits and marks the rest imageOverBudget', () => {
  const image = (bytes: number): { data: string; mimeType: string } => ({
    data: Buffer.alloc(bytes).toString('base64'),
    mimeType: 'image/png'
  })
  const failed = new Error(t('linear.tools.imageNotImage'))
  expect(keepWithinBudget([image(40), failed, image(50), image(20), image(5)], 100)).toEqual([
    { kept: true },
    { kept: false, reason: t('linear.tools.imageNotImage') },
    { kept: true },
    { kept: false, reason: t('linear.tools.imageOverBudget') },
    { kept: false, reason: t('linear.tools.imageOverBudget') }
  ])
})
