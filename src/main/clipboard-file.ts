import type { FileHandle } from 'node:fs/promises'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MAX_SOURCE_BYTES } from '../shared/prompt-images'
import { t } from '../renderer/src/strings/t'
import type { ClipboardFile } from '../shared/types'
import { splitLines } from '../shared/lines'
import { openNoFollow } from './open-no-follow'
import { isDevicePath } from './path-check'
import { platform } from './platform'

async function readFileUrl(url: string): Promise<ClipboardFile> {
  let file: FileHandle
  let name: string
  try {
    const path = fileURLToPath(url, { windows: platform === 'windows' })
    if (isDevicePath(path)) throw new Error()
    name = basename(path)
    file = await openNoFollow(path, 'read')
  } catch (error) {
    throw new Error(t('images.unreadable'), { cause: error })
  }
  try {
    const stat = await file.stat()
    if (!stat.isFile()) throw new Error(t('images.unreadable'))
    if (stat.size > MAX_SOURCE_BYTES) throw new Error(t('images.sourceTooLarge'))
    const data = await file.readFile()
    if (data.length > MAX_SOURCE_BYTES) throw new Error(t('images.sourceTooLarge'))
    return { name, bytes: new Uint8Array(data) }
  } finally {
    await file.close()
  }
}

export async function clipboardUrl(items: Electron.ClipboardItem[]): Promise<string | null> {
  const item = items.find((item) => item.types.includes('text/uri-list'))
  if (!item) return null
  const text = await (await item.getType('text/uri-list')).text()
  return splitLines(text).find((line) => line.trim() && !line.startsWith('#')) ?? null
}

export async function readClipboardFile(
  clipboard: Pick<Electron.Clipboard, 'read'>
): Promise<ClipboardFile | null> {
  let url: string | null
  try {
    url = await clipboardUrl(await clipboard.read())
  } catch (error) {
    throw new Error(t('images.unreadable'), { cause: error })
  }
  return url ? readFileUrl(url) : null
}
