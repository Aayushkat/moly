import { afterEach, expect, it, vi, type Mock } from 'vitest'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import {
  finishedHiggsfieldImages,
  isHiggsfieldResultUrl,
  isHiggsfieldPlanRefusal
} from '../../src/shared/higgsfield'
import { enrichHiggsfieldResult } from '../../src/main/higgsfield/results'
import { solidPng } from '../fixtures/png'
import { t } from '../../src/renderer/src/strings/t'

const decodeImage = vi.hoisted(() => vi.fn(() => ({ isEmpty: () => true })))
vi.mock('electron', () => ({ nativeImage: { createFromBuffer: decodeImage } }))

const url = 'https://cdn.higgsfield.ai/result.png'
const png = solidPng(2, 2)
const signal = new AbortController().signal
const job = (
  result_url = url,
  type = 'image',
  status = 'completed'
): { status: string; type: string; result_url: string } => ({
  status,
  type,
  result_url
})
const result = (jobs = [job()]): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify({ jobs }) }]
})
const serve = (): Mock<typeof fetch> =>
  vi.fn<typeof fetch>().mockImplementation(async () => new Response(new Uint8Array(png)))
afterEach(() => vi.useRealTimers())

it.each(['jobs_wait', 'show_generation_by_ids'])(
  'adds image content to %s without changing text or metadata',
  async (name) => {
    const original = { ...result(), _meta: { preserved: true } }
    const fetchImpl = serve()
    expect(await enrichHiggsfieldResult(name, original, fetchImpl, signal)).toEqual({
      ...original,
      content: [
        ...original.content,
        { type: 'image', mimeType: 'image/png', data: png.toString('base64') }
      ]
    })
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
      url,
      expect.objectContaining({ redirect: 'manual' })
    )
    expect(fetchImpl.mock.calls[0][1]?.headers).toBeUndefined()
  }
)
it('recognizes structured and JSON text finished images, deduplicating and capping at four', async () => {
  const original = result(Array.from({ length: 6 }, (_, i) => job(`${url}?n=${i}`)))
  original.structuredContent = { jobs: [job(`${url}?n=0`)] }
  expect(finishedHiggsfieldImages('jobs_wait', original)).toHaveLength(4)
  const fetchImpl = serve()
  expect(
    (await enrichHiggsfieldResult('jobs_wait', original, fetchImpl, signal)).content
  ).toHaveLength(5)
  expect(fetchImpl).toHaveBeenCalledTimes(4)
})
it.each([
  'https://foreign.test/a.png',
  'http://cdn.higgsfield.ai/a.png',
  'https://cdn.higgsfield.ai.evil.test/a.png',
  'https://user:password@cdn.higgsfield.ai/a.png',
  'https://cdn.higgsfield.ai:444/a.png'
])('refuses %s without fetching', async (foreign) => {
  expect(isHiggsfieldResultUrl(foreign)).toBe(false)
  const original = result([job(foreign)])
  const fetchImpl = serve()
  expect(await enrichHiggsfieldResult('jobs_wait', original, fetchImpl, signal)).toBe(original)
  expect(fetchImpl).not.toHaveBeenCalled()
})
it.each(['video', 'audio'])('does not download %s or its image preview', async (type) => {
  const original = result([job(url, type)])
  const fetchImpl = serve()
  expect(await enrichHiggsfieldResult('jobs_wait', original, fetchImpl, signal)).toBe(original)
  expect(fetchImpl).not.toHaveBeenCalled()
})
it('ignores unfinished images, errors and other tools', () => {
  expect(finishedHiggsfieldImages('jobs_wait', result([job(url, 'image', 'in_progress')]))).toEqual(
    []
  )
  expect(finishedHiggsfieldImages('jobs_wait', { ...result(), isError: true })).toEqual([])
  expect(finishedHiggsfieldImages('generate_image', result())).toEqual([])
})
it.each(['redirect', 'length', 'stream', 'network', 'invalid'])(
  'keeps the exact result on %s failure',
  async (failure) => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => {
      if (failure === 'network') throw new Error('offline')
      if (failure === 'redirect') return Response.redirect('https://foreign.test/a.png')
      if (failure === 'length')
        return new Response(new Uint8Array(png), { headers: { 'Content-Length': '10485761' } })
      if (failure === 'stream') return new Response(new Uint8Array(10485761))
      return new Response('not an image')
    })
    const original = result()
    expect(await enrichHiggsfieldResult('jobs_wait', original, fetchImpl, signal)).toBe(original)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  }
)
it('aborts a stalled download and clears its timer', async () => {
  vi.useFakeTimers()
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(
    async (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
  )
  const original = result()
  const pending = enrichHiggsfieldResult('jobs_wait', original, fetchImpl, signal)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(await pending).toBe(original)
  expect(vi.getTimerCount()).toBe(0)
})
it.each(['generate_image', 'generate_video', 'generate_audio'])(
  'appends only a hint to a %s plan refusal',
  async (name) => {
    const original: CallToolResult = {
      isError: true,
      content: [{ type: 'text', text: 'Error starting generation: Requires basic plan or higher.' }]
    }
    expect(isHiggsfieldPlanRefusal(name, original)).toBe(true)
    const fetchImpl = serve()
    expect(await enrichHiggsfieldResult(name, original, fetchImpl, signal)).toEqual({
      ...original,
      content: [...original.content, { type: 'text', text: t('higgsfield.modelUnavailable') }]
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  }
)
it('passes unrelated errors, successful text and non-generation tools unchanged', async () => {
  for (const [name, isError, text] of [
    ['generate_image', true, 'Network unavailable'],
    ['generate_image', false, 'Requires basic plan or higher.'],
    ['balance', true, 'Requires basic plan or higher.']
  ] as const) {
    const original: CallToolResult = { isError, content: [{ type: 'text', text }] }
    expect(await enrichHiggsfieldResult(name, original, serve(), signal)).toBe(original)
  }
})

it('recognizes raw SDK results without taking input or preview URLs', () => {
  const original: CallToolResult = {
    content: [],
    structuredContent: {
      jobs: [
        {
          status: 'completed',
          results: { raw: { url } },
          input: { url: 'https://cdn.higgsfield.ai/input.png' }
        },
        { status: 'completed', type: 'video', results: { raw: { url }, preview: { url } } }
      ]
    }
  }
  expect(finishedHiggsfieldImages('show_generation_by_ids', original)).toEqual([url])
})
it('accepts only the explicit result hosts', () => {
  expect(isHiggsfieldResultUrl(url)).toBe(true)
  expect(isHiggsfieldResultUrl('https://d8j0ntlcm91z4.cloudfront.net/image.png')).toBe(true)
  expect(isHiggsfieldResultUrl('https://other.cloudfront.net/image.png')).toBe(false)
})
it('cancels an oversized stream before reading the remaining bytes', async () => {
  const cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(10485761))
    },
    cancel
  })
  const original = result()
  expect(
    await enrichHiggsfieldResult('jobs_wait', original, async () => new Response(body), signal)
  ).toBe(original)
  expect(cancel).toHaveBeenCalledOnce()
})
it('respects caller cancellation during the download', async () => {
  const controller = new AbortController()
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(
    async (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
  )
  const original = result()
  const pending = enrichHiggsfieldResult('jobs_wait', original, fetchImpl, controller.signal)
  controller.abort()
  expect(await pending).toBe(original)
})

it('clears the download timer after success and HTTP refusal', async () => {
  vi.useFakeTimers()
  const original = result()
  await enrichHiggsfieldResult('jobs_wait', original, serve(), signal)
  expect(vi.getTimerCount()).toBe(0)
  const cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>({ cancel })
  expect(
    await enrichHiggsfieldResult(
      'jobs_wait',
      original,
      async () => new Response(body, { status: 403 }),
      signal
    )
  ).toBe(original)
  expect(cancel).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('keeps every original block when one of several image downloads fails', async () => {
  const original = result([job(), job(`${url}?missing`)])
  original.content.push({ type: 'text', text: 'The result URLs remain available.' })
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input) => {
    if (String(input).endsWith('?missing')) throw new Error('offline')
    return new Response(new Uint8Array(png))
  })
  expect(await enrichHiggsfieldResult('jobs_wait', original, fetchImpl, signal)).toEqual({
    ...original,
    content: [
      ...original.content,
      { type: 'image', mimeType: 'image/png', data: png.toString('base64') }
    ]
  })
})

it('keeps oversized WebP results as links when nativeImage cannot decode them', async () => {
  const bytes = Buffer.alloc(30)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WEBP', 8)
  bytes.write('VP8X', 12)
  bytes.writeUInt32LE(10, 16)
  bytes.writeUIntLE(4095, 24, 3)
  bytes.writeUIntLE(4095, 27, 3)
  const original = result([job('https://cdn.higgsfield.ai/result.webp')])
  expect(
    await enrichHiggsfieldResult(
      'jobs_wait',
      original,
      async () => new Response(new Uint8Array(bytes)),
      signal
    )
  ).toBe(original)
  expect(decodeImage).toHaveBeenCalledExactlyOnceWith(bytes)
})
