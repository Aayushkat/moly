import type { NativeImage } from 'electron'
import type { Size } from '../../src/shared/frontend-mode'
import { describe, expect, it, vi } from 'vitest'
import {
  AREA_CROP_MAX,
  capturePreviewCrop,
  cropRectFor,
  fitWithin,
  PreviewResizedError,
  scalesAgree
} from '../../src/main/preview/capture'

function fakeImage(size: Size): { image: NativeImage; calls: string[] } {
  const calls: string[] = []
  const make = (current: Size): unknown => ({
    isEmpty: () => false,
    getSize: () => current,
    crop: (rect: Size & { x: number; y: number }) => {
      calls.push(`crop ${rect.x},${rect.y} ${rect.width}x${rect.height}`)
      return make({ width: rect.width, height: rect.height })
    },
    resize: (to: Size) => {
      calls.push(`resize ${to.width}x${to.height}`)
      return make(to)
    },
    toJPEG: (quality: number) => {
      calls.push(`jpeg ${quality} ${current.width}x${current.height}`)
      return Buffer.from('jpeg-bytes')
    }
  })
  return { image: make(size) as NativeImage, calls }
}

describe('preview-crop', () => {
  it('fits a size inside a maximum without enlarging', () => {
    expect(fitWithin({ width: 1200, height: 600 }, { width: 600, height: 300 })).toEqual({
      width: 600,
      height: 300
    })
    expect(fitWithin({ width: 300, height: 100 }, { width: 600, height: 300 })).toEqual({
      width: 300,
      height: 100
    })
    expect(fitWithin({ width: 1000, height: 1000 }, { width: 640, height: 400 })).toEqual({
      width: 400,
      height: 400
    })
  })

  it('maps a viewport box onto the captured image', () => {
    const box = { x: 10, y: 20, width: 100, height: 50 }
    const viewport = { width: 800, height: 600 }
    expect(cropRectFor(box, viewport, { width: 1600, height: 1200 })).toEqual({
      x: 20,
      y: 40,
      width: 200,
      height: 100
    })
    expect(cropRectFor(box, viewport, viewport)).toEqual(box)
    expect(cropRectFor({ x: 900, y: 20, width: 50, height: 50 }, viewport, viewport)).toBeNull()
    expect(cropRectFor({ x: 750, y: 580, width: 100, height: 100 }, viewport, viewport)).toEqual({
      x: 750,
      y: 580,
      width: 50,
      height: 20
    })
  })

  it('crops, shrinks to the maximum and returns a JPEG', async () => {
    const { image, calls } = fakeImage({ width: 1600, height: 1200 })
    const wc = { capturePage: vi.fn(async () => image) }
    const crop = await capturePreviewCrop(
      wc,
      { x: 0, y: 0, width: 600, height: 300 },
      { width: 800, height: 600 },
      AREA_CROP_MAX
    )
    expect(calls).toEqual(['crop 0,0 1200x600', 'resize 600x300', 'jpeg 80 600x300'])
    expect(crop).toEqual({
      mimeType: 'image/jpeg',
      data: Buffer.from('jpeg-bytes').toString('base64')
    })
  })

  it('resizes the whole image for a null box', async () => {
    const { image, calls } = fakeImage({ width: 1600, height: 1200 })
    await capturePreviewCrop(
      { capturePage: async () => image },
      null,
      { width: 800, height: 600 },
      { width: 640, height: 400 }
    )
    expect(calls).toEqual(['resize 533x400', 'jpeg 80 533x400'])
  })

  it('refuses a box outside the captured viewport instead of sending the whole page', async () => {
    const { image, calls } = fakeImage({ width: 1600, height: 1200 })
    await expect(
      capturePreviewCrop(
        { capturePage: async () => image },
        { x: 900, y: 20, width: 50, height: 50 },
        { width: 800, height: 600 },
        AREA_CROP_MAX
      )
    ).rejects.toThrow('The area could not be measured, so it has no crop')
    expect(calls).toEqual([])
  })

  it('refuses a capture whose horizontal and vertical scales disagree', async () => {
    const { image, calls } = fakeImage({ width: 1600, height: 1000 })
    await expect(
      capturePreviewCrop(
        { capturePage: async () => image },
        { x: 0, y: 0, width: 100, height: 100 },
        { width: 800, height: 600 },
        AREA_CROP_MAX
      )
    ).rejects.toBeInstanceOf(PreviewResizedError)
    expect(calls).toEqual([])
  })

  it('tolerates a pixel of rounding on a small viewport but not a resized preview', () => {
    expect(scalesAgree({ width: 50, height: 30 }, { width: 100, height: 62 })).toBe(true)
    expect(scalesAgree({ width: 800, height: 600 }, { width: 1600, height: 1000 })).toBe(false)
  })
})
