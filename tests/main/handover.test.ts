import { mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { readHandover, writeHandover } from '../../src/main/agents/handover'
import { t } from '../../src/renderer/src/strings/t'

const system = vi.hoisted(() => ({ platform: 'mac' as 'mac' | 'windows' }))
vi.mock('../../src/main/platform', () => ({
  get platform() {
    return system.platform
  }
}))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, writeFile: vi.fn(actual.writeFile), realpath: vi.fn(actual.realpath) }
})

async function handoverFolder(): Promise<{ dir: string; file: string; link: string }> {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  const dir = await actual.realpath(await mkdtemp(join(tmpdir(), 'handover-case-')))
  await writeFile(join(dir, 's-1.md'), 'notes')
  await writeFile(join(dir, 'other.txt'), 'other')
  await symlink(join(dir, 'other.txt'), join(dir, 's-2.md'))
  return { dir, file: join(dir, 's-1.md'), link: join(dir, 's-2.md') }
}

// The handover folder resolves in upper case, the file's parent as on disk.
function folderInUpperCase(dir: string): void {
  vi.mocked(realpath).mockImplementationOnce(async () => dir.toUpperCase())
}

afterEach(() => {
  system.platform = 'mac'
})

it('on macOS refuses a handover whose folder resolves in another letter case', async () => {
  const { dir, file } = await handoverFolder()
  try {
    folderInUpperCase(dir)
    await expect(readHandover(dir, file)).rejects.toThrow(t('compact.invalidFile'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('on windows reads a handover whose folder resolves in another letter case', async () => {
  system.platform = 'windows'
  const { dir, file } = await handoverFolder()
  try {
    folderInUpperCase(dir)
    expect(await readHandover(dir, file)).toBe('notes')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('on windows refuses a link as the handover file for reading and writing', async () => {
  system.platform = 'windows'
  const { dir, link } = await handoverFolder()
  try {
    await expect(readHandover(dir, link)).rejects.toThrow(t('compact.invalidFile'))
    await expect(writeHandover(dir, link, 'x')).rejects.toThrow(t('compact.invalidFile'))
    expect(await readFile(join(dir, 'other.txt'), 'utf8')).toBe('other')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('a partial write failure preserves the previous handover and removes its temporary file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'handover-'))
  const file = join(dir, 's-1.md')
  await writeFile(file, 'original')
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(writeFile).mockImplementationOnce(async (path, _text, options) => {
    await actual.writeFile(path, 'partial', options)
    throw new Error('write failed')
  })
  try {
    await expect(writeHandover(dir, file, 'replacement')).rejects.toThrow('write failed')
    expect(await readFile(file, 'utf8')).toBe('original')
    expect(await readdir(dir)).toEqual(['s-1.md'])
  } finally {
    vi.mocked(writeFile).mockImplementation(actual.writeFile)
    await rm(dir, { recursive: true, force: true })
  }
})

it('removeHandovers names the file it could not delete, keeps a file a staying session names and removes one a removed session names', async () => {
  const { removeHandovers } = await import('../../src/main/agents/handover')
  const dir = await mkdtemp(join(tmpdir(), 'handover-remove-'))
  try {
    const kept = join(dir, 's-1.md')
    const named = join(dir, 'custom.md')
    await writeFile(kept, 'keep')
    await writeFile(named, 'delete')
    await removeHandovers(dir, new Set(['s']), { keep: new Set([kept]), named: [named] })
    expect(await readdir(dir)).toEqual(['s-1.md'])
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(dir, 's-2.md'))
    await expect(removeHandovers(dir, new Set(['s']), { keep: new Set([kept]) })).rejects.toThrow(
      join(dir, 's-2.md')
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
it('removeHandovers reports only deletes that took effect before a failure', async () => {
  const { removeHandovers } = await import('../../src/main/agents/handover')
  const { mkdir } = await import('node:fs/promises')
  const dir = await mkdtemp(join(tmpdir(), 'handover-remove-'))
  const deleted = vi.fn()
  try {
    await mkdir(join(dir, 's-1.md'))
    await expect(removeHandovers(dir, new Set(['s']), { deleted })).rejects.toThrow()
    expect(deleted).not.toHaveBeenCalled()
    await rm(join(dir, 's-1.md'), { recursive: true })
    await writeFile(join(dir, 's-1.md'), 'delete')
    await mkdir(join(dir, 's-2.md'))
    await expect(removeHandovers(dir, new Set(['s']), { deleted })).rejects.toThrow()
    expect(deleted).toHaveBeenCalledTimes(1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
