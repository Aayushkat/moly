import { afterEach, expect, it, vi } from 'vitest'
import { shrinkHiggsfieldImage } from '../../src/main/higgsfield/results'
import { solidPng } from '../fixtures/png'
import { MAX_IMAGE_BYTES } from '../../src/shared/prompt-images'

const codec = vi.hoisted(() => ({
  png: vi.fn<() => Buffer>(),
  jpeg: vi.fn<(quality: number) => Buffer>(),
  resize: vi.fn<(size: { width: number; height: number; quality: string }) => void>(),
  decode: vi.fn()
}))
vi.mock('electron', () => ({
  nativeImage: {
    createFromBuffer: (bytes: Buffer) => {
      codec.decode(bytes)
      return {
        isEmpty: () => false,
        getSize: () => ({ width: 4000, height: 2000 }),
        resize: (size: { width: number; height: number; quality: string }) => {
          codec.resize(size)
          return { toPNG: codec.png, toJPEG: codec.jpeg }
        }
      }
    }
  }
}))
afterEach(() => vi.resetAllMocks())
it('shrinks oversized images using attachment dimensions and PNG first', async () => {
  const encoded = solidPng(2, 2)
  codec.png.mockReturnValue(encoded)
  expect(await shrinkHiggsfieldImage(solidPng(4000, 2000))).toEqual({
    type: 'image',
    mimeType: 'image/png',
    data: encoded.toString('base64')
  })
  expect(codec.resize).toHaveBeenCalledWith({ width: 2000, height: 1000, quality: 'best' })
  expect(codec.jpeg).not.toHaveBeenCalled()
})
it('uses attachment JPEG quality and progressive sizes to fit the byte cap', async () => {
  const large = Buffer.alloc(MAX_IMAGE_BYTES + 1)
  codec.png.mockReturnValue(large)
  codec.jpeg.mockReturnValueOnce(large).mockReturnValue(Buffer.from([255, 216, 255]))
  expect(await shrinkHiggsfieldImage(solidPng(4000, 2000))).toMatchObject({
    mimeType: 'image/jpeg'
  })
  expect(codec.jpeg).toHaveBeenCalledWith(85)
  expect(codec.resize).toHaveBeenLastCalledWith({ width: 1800, height: 900, quality: 'best' })
})
it('refuses images above the attachment pixel cap before decoding', async () => {
  const bytes = solidPng(2, 2)
  bytes.writeUInt32BE(10000, 16)
  bytes.writeUInt32BE(10000, 20)
  expect(await shrinkHiggsfieldImage(bytes)).toBeNull()
  expect(codec.decode).not.toHaveBeenCalled()
})
