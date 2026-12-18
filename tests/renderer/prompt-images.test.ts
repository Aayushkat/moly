import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi, type Mock } from 'vitest'
import { solidPng } from '../fixtures/png'
import {
  MAX_IMAGE_BYTES,
  MAX_SOURCE_BYTES,
  fitImage,
  encodeAttempts,
  imageSizeOf
} from '../../src/shared/prompt-images'
import { readPromptImage, draftImagesProblem } from '../../src/renderer/src/prompt-images'
import { QueueList } from '../../src/renderer/src/components/QueueList'
import { t } from '../../src/renderer/src/strings/t'

function stubCanvas(
  convertToBlob: (options?: ImageEncodeOptions) => Promise<Blob>,
  bitmap: { width: number; height: number }
): { close: Mock<() => void>; drawImage: Mock } {
  const close = vi.fn<() => void>()
  const drawImage = vi.fn()
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({ ...bitmap, close }))
  )
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext(): { drawImage: Mock } {
        return { drawImage }
      }
      convertToBlob = convertToBlob
    }
  )
  return { close, drawImage }
}

afterEach(() => vi.unstubAllGlobals())

it('fitImage keeps the long edge within 2000 px and re-encodes only when needed', () => {
  for (const [width, height, bytes, w, h, reencode] of [
    [3000, 1500, 1e6, 2000, 1000, true],
    [1000, 3000, 1e6, 667, 2000, true],
    [1200, 800, 5e5, 1200, 800, false],
    [1200, 800, 4e6, 1200, 800, true],
    [2000, 2000, MAX_IMAGE_BYTES, 2000, 2000, false]
  ] as const)
    expect(fitImage(width, height, bytes)).toEqual({ width: w, height: h, reencode })
})

it('encodeAttempts tries PNG, then JPEG 0.85 at six shrinking sizes', () => {
  expect(encodeAttempts(2000, 1000)).toEqual([
    { width: 2000, height: 1000, mimeType: 'image/png' },
    ...[
      [2000, 1000],
      [1800, 900],
      [1620, 810],
      [1458, 729],
      [1312, 656],
      [1181, 590]
    ].map(([width, height]) => ({ width, height, mimeType: 'image/jpeg', quality: 0.85 }))
  ])
})

it('imageSizeOf reads PNG, GIF, JPEG and all three WebP headers', () => {
  const gif = Buffer.from('4749463839610a001400', 'hex')
  const jpeg = Buffer.from('ffd8ffe000040000ffc0000b080014000a01011100', 'hex')
  const webp = (kind: string, payload: number[]): Buffer => {
    const bytes = Buffer.alloc(20 + payload.length)
    bytes.write('RIFF')
    bytes.writeUInt32LE(bytes.length - 8, 4)
    bytes.write('WEBP', 8)
    bytes.write(kind, 12)
    bytes.writeUInt32LE(payload.length, 16)
    bytes.set(payload, 20)
    return bytes
  }
  const headers = [
    solidPng(10, 20),
    gif,
    jpeg,
    webp('VP8 ', [0, 0, 0, 0x9d, 1, 0x2a, 10, 0, 20, 0]),
    webp('VP8L', [0x2f, 9, 0xc0, 4, 0]),
    webp('VP8X', [0, 0, 0, 0, 9, 0, 0, 19, 0, 0])
  ]
  for (const bytes of headers) {
    expect(imageSizeOf(bytes)).toEqual({ width: 10, height: 20 })
    expect(imageSizeOf(bytes.subarray(0, 9))).toBeNull()
  }
  const zero = solidPng(1, 1)
  zero.writeUInt32BE(0, 16)
  expect(imageSizeOf(zero)).toBeNull()
})

it('readPromptImage refuses big or foreign files without decoding and keeps a small PNG', async () => {
  const decode = vi.fn()
  vi.stubGlobal('createImageBitmap', decode)
  const huge = solidPng(1, 1)
  huge.writeUInt32BE(10000, 16)
  huge.writeUInt32BE(10000, 20)
  for (const [file, message] of [
    [new File([new Uint8Array(huge)], 'huge.png'), 'images.sourceTooLarge'],
    [new File([new Uint8Array(MAX_SOURCE_BYTES + 1)], 'huge.png'), 'images.sourceTooLarge'],
    [new File(['hello'], 'notes.txt'), 'images.unsupportedType']
  ] as const)
    await expect(readPromptImage(file)).rejects.toThrow(t(message))
  const png = solidPng(10, 10)
  expect(await readPromptImage(new File([new Uint8Array(png)], 'small.png'))).toEqual({
    mimeType: 'image/png',
    data: png.toString('base64')
  })
  expect(decode).not.toHaveBeenCalled()
})

it('shrinks with bounded attempts and always closes the decoded bitmap', async () => {
  const convertToBlob = vi
    .fn()
    .mockResolvedValueOnce(new Blob([new Uint8Array(MAX_IMAGE_BYTES + 1)]))
    .mockResolvedValueOnce(new Blob([new Uint8Array(solidPng(1, 1))], { type: 'image/jpeg' }))
  const { close, drawImage } = stubCanvas(convertToBlob, { width: 1500, height: 3000 })
  const result = await readPromptImage(new File([new Uint8Array(solidPng(3000, 1500))], 'wide.png'))
  expect(result.mimeType).toBe('image/jpeg')
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1000, 2000)
  expect(close).toHaveBeenCalledTimes(1)
})

it('refuses a GIF that needs shrinking without decoding', async () => {
  const decode = vi.fn()
  vi.stubGlobal('createImageBitmap', decode)
  await expect(
    readPromptImage(new File([Buffer.from('474946383961b80b1400', 'hex')], 'wide.gif'))
  ).rejects.toThrow(t('images.gifTooLarge'))
  expect(decode).not.toHaveBeenCalled()
})

it('draftImagesProblem detects conversion, count and byte limits', () => {
  const ready = { id: 'a', name: 'a', image: { mimeType: 'image/png' as const, data: 'AAAA' } }
  expect(draftImagesProblem([ready])).toBeNull()
  expect(draftImagesProblem([{ ...ready, image: null }])).toBe('images.converting')
  expect(draftImagesProblem(Array(21).fill(ready))).toBe('images.tooMany')
  expect(
    draftImagesProblem(
      Array(6).fill({ ...ready, image: { ...ready.image, data: 'A'.repeat(5242880) } })
    )
  ).toBe('images.messageTooLarge')
})

it('QueueList shows image counts and keeps an image-only prompt editable', () => {
  const prompts = [1, 3].map((count) => ({
    id: String(count),
    sessionId: 's',
    text: '',
    status: 'queued' as const,
    createdAt: '',
    origin: 'user' as const,
    fromSessionId: null,
    startsTurn: true,
    images: Array.from({ length: count }, () => ({
      file: 'image.png',
      mimeType: 'image/png' as const
    }))
  }))
  const html = renderToStaticMarkup(
    createElement(QueueList, { sessionId: 's', prompts, canSteer: false })
  )
  expect(html).toContain('1 image')
  expect(html).toContain('3 images')
  expect(html).toContain(`aria-label="${t('queue.edit')}"`)
})

it('reports exhausted encodes and releases the bitmap on canvas failure', async () => {
  const convertToBlob = vi.fn(async () => new Blob([new Uint8Array(MAX_IMAGE_BYTES + 1)]))
  const { close } = stubCanvas(convertToBlob, { width: 3000, height: 1 })
  const file = new File([new Uint8Array(solidPng(3000, 1))], 'wide.png')
  await expect(readPromptImage(file)).rejects.toThrow(t('images.tooLarge'))
  expect(convertToBlob).toHaveBeenCalledTimes(7)
  expect(close).toHaveBeenCalledTimes(1)
  convertToBlob.mockRejectedValueOnce(new Error('Canvas failed'))
  await expect(readPromptImage(file)).rejects.toThrow(t('images.unreadable'))
  expect(close).toHaveBeenCalledTimes(2)
})

it('reports unreadable headers and decode failures without exposing their errors', async () => {
  const file = new File([new Uint8Array(solidPng(3000, 1))], 'wide.png')
  vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('private detail')))
  await expect(readPromptImage(file)).rejects.toThrow(t('images.unreadable'))
  await expect(
    readPromptImage(new File([new Uint8Array(solidPng(1, 1).subarray(0, 20))], 'broken.png'))
  ).rejects.toThrow(t('images.unreadable'))
  const gif = Buffer.from('4749463839610a001400', 'hex')
  expect(await readPromptImage(new File([gif], 'small.gif'))).toEqual({
    mimeType: 'image/gif',
    data: gif.toString('base64')
  })
})
