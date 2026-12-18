import type { PromptImage } from '../../shared/types'
import {
  base64Bytes,
  imageTypeOf,
  MAX_IMAGE_BYTES,
  fitImage,
  encodeAttempts,
  imageSizeOf,
  MAX_IMAGES,
  MAX_SOURCE_BYTES,
  MAX_SOURCE_PIXELS,
  messageImagesFit
} from '../../shared/prompt-images'
import { t } from './strings/t'

export interface DraftImage {
  id: string
  name: string
  image: PromptImage | null
}

export function readyImageBytes(drafts: readonly DraftImage[]): number[] {
  return drafts.flatMap(({ image }) => (image ? [base64Bytes(image.data)] : []))
}

export function draftImagesProblem(
  drafts: readonly DraftImage[]
): 'images.converting' | 'images.tooMany' | 'images.messageTooLarge' | null {
  if (drafts.length > MAX_IMAGES) return 'images.tooMany'
  if (messageImagesFit(readyImageBytes(drafts)).reason === 'bytes') return 'images.messageTooLarge'
  return drafts.some(({ image }) => image === null) ? 'images.converting' : null
}

export function base64(bytes: Uint8Array): string {
  const chunks: string[] = []
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)))
  return btoa(chunks.join(''))
}

export async function readPromptImage(file: File): Promise<PromptImage> {
  if (file.size > MAX_SOURCE_BYTES) throw new Error(t('images.sourceTooLarge'))
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    throw new Error(t('images.unreadable'))
  }
  const mimeType = imageTypeOf(bytes)
  if (!mimeType) throw new Error(t('images.unsupportedType'))
  const size = imageSizeOf(bytes)
  if (!size) throw new Error(t('images.unreadable'))
  if (size.width * size.height > MAX_SOURCE_PIXELS) throw new Error(t('images.sourceTooLarge'))
  const fit = fitImage(size.width, size.height, bytes.length)
  if (!fit.reencode) return { mimeType, data: base64(bytes) }
  if (mimeType === 'image/gif') throw new Error(t('images.gifTooLarge'))
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(new Blob([bytes], { type: mimeType }))
    const target = fitImage(bitmap.width, bitmap.height, bytes.length)
    for (const attempt of encodeAttempts(target.width, target.height)) {
      const canvas = new OffscreenCanvas(attempt.width, attempt.height)
      const context = canvas.getContext('2d')
      if (!context) throw new Error(t('images.unreadable'))
      context.drawImage(bitmap, 0, 0, attempt.width, attempt.height)
      const blob = await canvas.convertToBlob({ type: attempt.mimeType, quality: attempt.quality })
      if (blob.size <= MAX_IMAGE_BYTES)
        return {
          mimeType: attempt.mimeType,
          data: base64(new Uint8Array(await blob.arrayBuffer()))
        }
    }
  } catch {
    throw new Error(t('images.unreadable'))
  } finally {
    bitmap?.close()
  }
  throw new Error(t('images.tooLarge'))
}
