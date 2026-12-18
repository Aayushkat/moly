import { lstat, mkdtemp, open, rm, writeFile, truncate } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { readClipboardFile } from '../../src/main/clipboard-file'
import { MAX_SOURCE_BYTES } from '../../src/shared/prompt-images'
import { t } from '../../src/renderer/src/strings/t'

const system = vi.hoisted(() => ({ platform: 'mac' as 'mac' | 'windows' }))
vi.mock('../../src/main/platform', () => ({
  get platform() {
    return system.platform
  }
}))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, lstat: vi.fn(actual.lstat), open: vi.fn(actual.open) }
})

function clipboardWith(url: string): Pick<Electron.Clipboard, 'read'> {
  return {
    read: vi
      .fn()
      .mockResolvedValue([
        { types: ['text/uri-list'], getType: vi.fn().mockResolvedValue(new Blob([url])) }
      ])
  }
}

const roots: string[] = []
afterEach(async () => {
  system.platform = 'mac'
  vi.clearAllMocks()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

it('reads a Finder file URL and refuses oversized or removed files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'moly-clipboard-'))
  roots.push(root)
  const path = join(root, 'picture with spaces.png')
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  await writeFile(path, bytes)
  const clipboard = {
    read: vi.fn().mockResolvedValue([
      {
        types: ['text/uri-list'],
        getType: vi.fn().mockResolvedValue(new Blob([pathToFileURL(path).href]))
      }
    ])
  }
  expect(await readClipboardFile(clipboard)).toEqual({
    name: 'picture with spaces.png',
    bytes: new Uint8Array(bytes)
  })
  await truncate(path, MAX_SOURCE_BYTES + 1)
  await expect(readClipboardFile(clipboard)).rejects.toThrow(t('images.sourceTooLarge'))
  await rm(path)
  await expect(readClipboardFile(clipboard)).rejects.toThrow(t('images.unreadable'))
})

it('sanitizes clipboard access errors', async () => {
  await expect(
    readClipboardFile({ read: vi.fn().mockRejectedValue(new Error('/private/path')) })
  ).rejects.toThrow(t('images.unreadable'))
})

it('returns nothing without a URI list or URL line', async () => {
  expect(await readClipboardFile({ read: vi.fn().mockResolvedValue([]) })).toBeNull()
  expect(
    await readClipboardFile({ read: vi.fn().mockResolvedValue([{ types: ['text/plain'] }]) })
  ).toBeNull()
  expect(
    await readClipboardFile({
      read: vi.fn().mockResolvedValue([
        {
          types: ['text/uri-list'],
          getType: vi.fn().mockResolvedValue(new Blob(['# comment\n']))
        }
      ])
    })
  ).toBeNull()
})

it('on windows refuses device paths before opening them', async () => {
  system.platform = 'windows'
  for (const url of ['file://./pipe/x', 'file:////?/C:/x.png']) {
    await expect(readClipboardFile(clipboardWith(url))).rejects.toThrow(t('images.unreadable'))
  }
  expect(lstat).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
})
