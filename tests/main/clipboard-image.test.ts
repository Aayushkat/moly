import { expect, it, vi } from 'vitest'
import { peekClipboardImage, readClipboardImage } from '../../src/main/clipboard-image'
import { MAX_SOURCE_BYTES } from '../../src/shared/prompt-images'
import { t } from '../../src/renderer/src/strings/t'

function png(width: number, height: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(33)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

function clipboardHolding(...items: Record<string, Blob>[]): Pick<Electron.Clipboard, 'read'> {
  return {
    read: vi.fn().mockResolvedValue(
      items.map((blobs) => ({
        types: Object.keys(blobs),
        getType: vi.fn(async (type: string) => blobs[type])
      }))
    )
  }
}

it('peeks an image as its fingerprint and size, and hands it over while the clipboard holds it', async () => {
  const bytes = png(1440, 900)
  const clipboard = clipboardHolding({ 'image/png': new Blob([bytes]) })
  const peeked = await peekClipboardImage(clipboard)
  expect(peeked).toMatchObject({ width: 1440, height: 900 })
  if (!peeked) throw new Error('no image peeked')
  expect(await readClipboardImage(clipboard, peeked.key)).toEqual(bytes)
  const replaced = clipboardHolding({ 'image/png': new Blob([png(640, 480)]) })
  expect(await readClipboardImage(replaced, peeked.key)).toBeNull()
})

it('offers an image that carries its web address', async () => {
  const clipboard = clipboardHolding({
    'text/uri-list': new Blob(['https://example.com/cat.png']),
    'image/png': new Blob([png(300, 200)])
  })
  expect(await peekClipboardImage(clipboard)).toMatchObject({ width: 300, height: 200 })
})

it('offers nothing for text, a copied file with its icon, or an image too large to attach', async () => {
  const icon = new Blob([png(512, 512)])
  expect(await peekClipboardImage(clipboardHolding({ 'text/plain': new Blob(['hi']) }))).toBeNull()
  expect(
    await peekClipboardImage(
      clipboardHolding({ 'text/uri-list': new Blob([' FILE:///a.pdf']), 'image/png': icon })
    )
  ).toBeNull()
  expect(
    await peekClipboardImage(
      clipboardHolding({ 'image/png': new Blob([new Uint8Array(MAX_SOURCE_BYTES + 1)]) })
    )
  ).toBeNull()
  expect(
    await peekClipboardImage(clipboardHolding({ 'image/png': new Blob([png(8000, 4001)]) }))
  ).toBeNull()
})

it('reports a clipboard it cannot read', async () => {
  const clipboard = { read: vi.fn().mockRejectedValue(new Error('denied')) }
  await expect(peekClipboardImage(clipboard)).rejects.toThrow(t('images.unreadable'))
  await expect(readClipboardImage(clipboard, 'key')).rejects.toThrow(t('images.unreadable'))
})
