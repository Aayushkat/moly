import type { CallToolResult, ImageContent } from '@modelcontextprotocol/sdk/types.js'
import { finishedHiggsfieldImages, isHiggsfieldPlanRefusal } from '../../shared/higgsfield'
import {
  encodeAttempts,
  fitImage,
  imageSizeOf,
  imageTypeOf,
  MAX_IMAGE_BYTES,
  MAX_SOURCE_PIXELS
} from '../../shared/prompt-images'
import { tEnglish } from '../../renderer/src/strings/t'
import { boundedDownload } from './download'
import { MEDIA_LIMITS } from './media'

export async function shrinkHiggsfieldImage(bytes: Buffer): Promise<ImageContent | null> {
  const mimeType = imageTypeOf(bytes)
  const size = imageSizeOf(bytes)
  if (!mimeType || !size || size.width * size.height > MAX_SOURCE_PIXELS) return null
  const fit = fitImage(size.width, size.height, bytes.length)
  if (!fit.reencode) return { type: 'image', mimeType, data: bytes.toString('base64') }
  if (mimeType === 'image/gif') return null
  const { nativeImage } = await import('electron')
  // nativeImage cannot decode WebP, so images requiring re-encoding stay links.
  const image = nativeImage.createFromBuffer(bytes)
  if (image.isEmpty()) return null
  for (const attempt of encodeAttempts(fit.width, fit.height)) {
    const resized = image.resize({ width: attempt.width, height: attempt.height, quality: 'best' })
    const encoded =
      attempt.mimeType === 'image/png'
        ? resized.toPNG()
        : resized.toJPEG(Math.round((attempt.quality ?? 1) * 100))
    if (encoded.length <= MAX_IMAGE_BYTES)
      return { type: 'image', mimeType: attempt.mimeType, data: encoded.toString('base64') }
  }
  return null
}

async function download(
  url: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal
): Promise<ImageContent | null> {
  try {
    const chunks: Uint8Array[] = []
    for await (const chunk of boundedDownload(url, MEDIA_LIMITS.image, fetchImpl, signal))
      chunks.push(chunk)
    return await shrinkHiggsfieldImage(Buffer.concat(chunks))
  } catch {
    // Enrichment is optional: the original remote result remains usable through its URL.
    return null
  }
}

export async function enrichHiggsfieldResult(
  name: string,
  result: CallToolResult,
  fetchImpl: typeof fetch,
  signal: AbortSignal
): Promise<CallToolResult> {
  if (isHiggsfieldPlanRefusal(name, result))
    return {
      ...result,
      content: [...result.content, { type: 'text', text: tEnglish('higgsfield.modelUnavailable') }]
    }
  const images = (
    await Promise.all(
      finishedHiggsfieldImages(name, result).map((url) => download(url, fetchImpl, signal))
    )
  ).filter((image) => image !== null)
  return images.length ? { ...result, content: [...result.content, ...images] } : result
}
