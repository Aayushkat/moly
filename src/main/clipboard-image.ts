import { createHash } from 'node:crypto'
import { MAX_SOURCE_BYTES, MAX_SOURCE_PIXELS, imageSizeOf } from '../shared/prompt-images'
import { t } from '../renderer/src/strings/t'
import type { ClipboardImage } from '../shared/types'
import { clipboardUrl } from './clipboard-file'

type Clipboard = Pick<Electron.Clipboard, 'read'>

// A file copied in Finder also carries its icon as an image, so a file URL means no image.
// Images the chat would refuse as too large count as none: the offer is passive, and pasting
// them still reports the limit.
async function clipboardPng(clipboard: Clipboard): Promise<Uint8Array | null> {
  try {
    const items = await clipboard.read()
    const url = await clipboardUrl(items)
    if (url && URL.parse(url.trim())?.protocol === 'file:') return null
    const item = items.find((item) => item.types.includes('image/png'))
    if (!item) return null
    const blob = await item.getType('image/png')
    if (blob.size > MAX_SOURCE_BYTES) return null
    return new Uint8Array(await blob.arrayBuffer())
  } catch (error) {
    throw new Error(t('images.unreadable'), { cause: error })
  }
}

const fingerprint = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

export async function peekClipboardImage(clipboard: Clipboard): Promise<ClipboardImage | null> {
  const bytes = await clipboardPng(clipboard)
  const size = bytes && imageSizeOf(bytes)
  if (!bytes || !size || size.width * size.height > MAX_SOURCE_PIXELS) return null
  return { key: fingerprint(bytes), ...size }
}

export async function readClipboardImage(
  clipboard: Clipboard,
  key: string
): Promise<Uint8Array | null> {
  const bytes = await clipboardPng(clipboard)
  return bytes && fingerprint(bytes) === key ? bytes : null
}
