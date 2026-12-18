import { PROMPT_IMAGE_TYPES, type PromptImage } from './types'

export const MAX_IMAGE_EDGE = 2000
export const MAX_IMAGE_BYTES = 3_932_160
export const MAX_IMAGES = 20
export const MAX_MESSAGE_IMAGE_BYTES = 20_971_520
export const MAX_SOURCE_BYTES = 33_554_432
export const MAX_SOURCE_PIXELS = 32_000_000

export function imageTypeOf(bytes: Uint8Array): PromptImage['mimeType'] | null {
  const matches = (signature: readonly number[], offset = 0): boolean =>
    signature.every((byte, i) => bytes[offset + i] === byte)
  if (matches([137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png'
  if (matches([255, 216, 255])) return 'image/jpeg'
  if (matches([71, 73, 70, 56]) && (bytes[4] === 55 || bytes[4] === 57) && bytes[5] === 97)
    return 'image/gif'
  if (matches([82, 73, 70, 70]) && matches([87, 69, 66, 80], 8)) return 'image/webp'
  return null
}

export function base64Bytes(data: string): number {
  return (data.length / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
}

export function messageImagesFit(sizes: readonly number[]): {
  fit: number
  reason: 'count' | 'bytes' | null
} {
  let total = 0
  for (let i = 0; i < sizes.length; i++) {
    if (i >= MAX_IMAGES) return { fit: i, reason: 'count' }
    total += sizes[i]
    if (total > MAX_MESSAGE_IMAGE_BYTES) return { fit: i, reason: 'bytes' }
  }
  return { fit: sizes.length, reason: null }
}

export function toDataUrl(image: PromptImage): string {
  return `data:${image.mimeType};base64,${image.data}`
}

export function fromDataUrl(url: string): PromptImage | null {
  for (const mimeType of PROMPT_IMAGE_TYPES) {
    const prefix = `data:${mimeType};base64,`
    if (url.startsWith(prefix)) return { mimeType, data: url.slice(prefix.length) }
  }
  return null
}

export function fitImage(
  width: number,
  height: number,
  bytes: number
): { width: number; height: number; reencode: boolean } {
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    reencode: scale < 1 || bytes > MAX_IMAGE_BYTES
  }
}

export interface EncodeAttempt {
  width: number
  height: number
  mimeType: 'image/png' | 'image/jpeg'
  quality?: number
}

export function encodeAttempts(width: number, height: number): EncodeAttempt[] {
  return [
    { width, height, mimeType: 'image/png' },
    ...Array.from({ length: 6 }, (_, i): EncodeAttempt => ({
      width: Math.max(1, Math.round(width * 0.9 ** i)),
      height: Math.max(1, Math.round(height * 0.9 ** i)),
      mimeType: 'image/jpeg',
      quality: 0.85
    }))
  ]
}

export function imageSizeOf(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const size = (width: number, height: number): { width: number; height: number } | null =>
    width > 0 && height > 0 ? { width, height } : null
  const tag = (offset: number, text: string): boolean =>
    [...text].every((char, i) => bytes[offset + i] === char.charCodeAt(0))
  switch (imageTypeOf(bytes)) {
    case 'image/png':
      return bytes.length >= 24 && tag(12, 'IHDR')
        ? size(view.getUint32(16), view.getUint32(20))
        : null
    case 'image/gif':
      return bytes.length >= 10 ? size(view.getUint16(6, true), view.getUint16(8, true)) : null
    case 'image/webp': {
      if (bytes.length < 20) return null
      if (tag(12, 'VP8X') && bytes.length >= 30) {
        const uint24 = (offset: number): number =>
          bytes[offset] + bytes[offset + 1] * 256 + bytes[offset + 2] * 65536
        return size(1 + uint24(24), 1 + uint24(27))
      }
      if (tag(12, 'VP8L') && bytes.length >= 25 && bytes[20] === 0x2f) {
        const bits = view.getUint32(21, true)
        return size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
      }
      if (
        tag(12, 'VP8 ') &&
        bytes.length >= 30 &&
        bytes[23] === 0x9d &&
        bytes[24] === 1 &&
        bytes[25] === 0x2a
      )
        return size(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff)
      return null
    }
    case 'image/jpeg': {
      let offset = 2
      while (offset < bytes.length) {
        if (bytes[offset++] !== 0xff) return null
        while (bytes[offset] === 0xff) offset++
        const marker = bytes[offset++]
        if (marker === undefined || marker === 0xda || marker === 0xd9) return null
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
        if (offset + 2 > bytes.length) return null
        const length = view.getUint16(offset)
        if (length < 2 || offset + length > bytes.length) return null
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
          return length >= 8 ? size(view.getUint16(offset + 5), view.getUint16(offset + 3)) : null
        offset += length
      }
      return null
    }
    default:
      return null
  }
}
