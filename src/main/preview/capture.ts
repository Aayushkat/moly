import type { NativeImage, WebContents } from 'electron'
import type { Box, Size } from '../../shared/frontend-mode'
import type { PromptImage } from '../../shared/types'
import { t, tEnglish } from '../../renderer/src/strings/t'

type CaptureSource = Pick<WebContents, 'capturePage'>
const pendingCaptures = new WeakMap<CaptureSource, Promise<NativeImage | null>>()

function capture(wc: CaptureSource): Promise<NativeImage | null> {
  const pending = pendingCaptures.get(wc)
  if (pending) return pending
  const result = Promise.resolve()
    .then(() => wc.capturePage())
    .catch(() => null)
    .finally(() => pendingCaptures.delete(wc))
  pendingCaptures.set(wc, result)
  return result
}

function waitAtMost(
  ms: number,
  signal?: AbortSignal,
  pending?: Promise<NativeImage | null>
): Promise<NativeImage | null> {
  return new Promise((resolve, reject) => {
    const done = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    const abort = (): void => {
      done()
      reject(new Error(tEnglish('preview.cdp.closed')))
    }
    const timer = setTimeout(() => {
      done()
      resolve(null)
    }, ms)
    signal?.addEventListener('abort', abort)
    if (signal?.aborted) abort()
    else
      void pending?.then((image) => {
        done()
        resolve(image)
      })
  })
}

export async function capturePreviewImage(
  wc: CaptureSource,
  {
    deadlineMs = 15_000,
    attemptMs = 1_500,
    retryMs = 100,
    signal
  }: {
    deadlineMs?: number
    attemptMs?: number
    retryMs?: number
    signal?: AbortSignal
  } = {}
): Promise<NativeImage> {
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error(tEnglish('preview.cdp.closed'))
    const pending = capture(wc)
    const image = await waitAtMost(Math.min(attemptMs, deadline - Date.now()), signal, pending)
    if (image && !image.isEmpty()) return image
    const remaining = deadline - Date.now()
    if (remaining > 0) await waitAtMost(Math.min(retryMs, remaining), signal)
  }
  throw new Error(t('preview.captureFailed'))
}

export const AREA_CROP_MAX: Size = { width: 600, height: 300 }
export const PAGE_SNAPSHOT_MAX: Size = { width: 640, height: 400 }
const CROP_JPEG_QUALITY = 80

export function fitWithin(size: Size, max: Size): Size {
  const scale = Math.min(1, max.width / size.width, max.height / size.height)
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale))
  }
}

// The page measures boxes in CSS pixels of its viewport; the capture is in device pixels.
export function cropRectFor(box: Box, viewport: Size, image: Size): Box | null {
  const scaleX = image.width / viewport.width
  const scaleY = image.height / viewport.height
  const left = Math.max(0, Math.round(box.x * scaleX))
  const top = Math.max(0, Math.round(box.y * scaleY))
  const right = Math.min(image.width, Math.round((box.x + box.width) * scaleX))
  const bottom = Math.min(image.height, Math.round((box.y + box.height) * scaleY))
  return right > left && bottom > top
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : null
}

const SCALE_TOLERANCE = 0.01

// Whole-pixel viewport and image sides can differ by one pixel each, which a small viewport turns into a large ratio.
export function scalesAgree(viewport: Size, image: Size): boolean {
  const tolerance = Math.max(SCALE_TOLERANCE, 2 / Math.min(viewport.width, viewport.height))
  const ratio = image.width / viewport.width / (image.height / viewport.height)
  return Math.abs(ratio - 1) <= tolerance
}

// The capture's horizontal and vertical scales disagree: the preview resized after the page measured the box.
export class PreviewResizedError extends Error {
  constructor() {
    super(t('frontend.cropResized'))
  }
}

export async function capturePreviewCrop(
  wc: CaptureSource,
  box: Box | null,
  viewport: Size,
  max: Size
): Promise<PromptImage> {
  const whole = await capturePreviewImage(wc)
  const size = whole.getSize()
  if (box && !scalesAgree(viewport, size)) throw new PreviewResizedError()
  const rect = box && cropRectFor(box, viewport, size)
  if (box && !rect) throw new Error(t('frontend.cropFailed'))
  const region = rect ? whole.crop(rect) : whole
  const image = region.resize(fitWithin(region.getSize(), max))
  return { mimeType: 'image/jpeg', data: image.toJPEG(CROP_JPEG_QUALITY).toString('base64') }
}
