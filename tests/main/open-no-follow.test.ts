import { lstat, mkdir, mkdtemp, open, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openNoFollow } from '../../src/main/open-no-follow'
import type { Platform } from '../../src/shared/platform'

const system = vi.hoisted(() => ({ platform: 'mac' as Platform }))
vi.mock('../../src/main/platform', () => ({
  get platform() {
    return system.platform
  }
}))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, lstat: vi.fn(actual.lstat), open: vi.fn(actual.open) }
})

let root: string
let file: string
let other: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'open-no-follow-'))
  file = join(root, 'file.txt')
  other = join(root, 'other.txt')
  await writeFile(file, 'file')
  await writeFile(other, 'other')
})
afterEach(async () => {
  system.platform = 'mac'
  vi.clearAllMocks()
  await rm(root, { recursive: true, force: true })
})

describe.each<Platform>(['mac', 'windows'])('openNoFollow on %s', (platform) => {
  beforeEach(() => {
    system.platform = platform
  })

  it('reads a plain file and opens one for writing without truncating it', async () => {
    const reader = await openNoFollow(file, 'read')
    try {
      expect(await reader.readFile('utf8')).toBe('file')
    } finally {
      await reader.close()
    }
    await (await openNoFollow(file, 'write')).close()
    expect(await readFile(file, 'utf8')).toBe('file')
  })

  it('refuses a link to a file and a link to a folder at the last component', async () => {
    await symlink(other, join(root, 'to-file'))
    // A symbolic link to a folder stands in for a Windows junction: Node reports both as links.
    await mkdir(join(root, 'folder'))
    await symlink(join(root, 'folder'), join(root, 'junction'))
    for (const link of ['to-file', 'junction']) {
      for (const mode of ['read', 'write'] as const) {
        await expect(openNoFollow(join(root, link), mode)).rejects.toMatchObject({
          code: 'ELOOP'
        })
      }
    }
  })

  it('creates a free name and refuses a name taken by a dangling link', async () => {
    const created = await openNoFollow(join(root, 'new.txt'), 'create', { fileMode: 0o600 })
    try {
      await created.writeFile('new')
    } finally {
      await created.close()
    }
    expect(await readFile(join(root, 'new.txt'), 'utf8')).toBe('new')
    await symlink(join(root, 'missing'), join(root, 'dangling'))
    await expect(openNoFollow(join(root, 'dangling'), 'create')).rejects.toMatchObject({
      code: 'EEXIST'
    })
  })

  it('passes a missing file through as ENOENT', async () => {
    await expect(openNoFollow(join(root, 'missing'), 'read')).rejects.toMatchObject({
      code: 'ENOENT'
    })
  })
})

describe('openNoFollow on windows, link swapped in after the check', () => {
  it.each(['read', 'write'] as const)('refuses a %s and closes the handle', async (mode) => {
    system.platform = 'windows'
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(lstat).mockImplementationOnce((async (path: string, options: { bigint: true }) => {
      const before = await actual.lstat(path, options)
      await rm(path)
      await symlink(other, path)
      return before
    }) as typeof lstat)
    const close = vi.fn()
    vi.mocked(open).mockImplementationOnce(async (...args) => {
      const handle = await actual.open(...args)
      const closeHandle = handle.close.bind(handle)
      vi.spyOn(handle, 'close').mockImplementation(async () => {
        close()
        await closeHandle()
      })
      return handle
    })
    await expect(openNoFollow(file, mode)).rejects.toMatchObject({ code: 'ELOOP' })
    expect(close).toHaveBeenCalled()
    expect(await readFile(other, 'utf8')).toBe('other')
  })
})
