import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import type { PathLike } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CannotLink,
  ensureShared,
  linkShared,
  linkState,
  linkedFiles,
  unlinkShared,
  type LinkDeps
} from '../../src/main/shared-link'
import { t } from '../../src/renderer/src/strings/t'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))

const LEDGER = '.molylab-links.json'
let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'shared-link-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

// A junction cannot be made on the Mac; the injected symlink records the call and makes a real symbolic link
// as its stand-in, which Node reads the same way it reads a junction on Windows.
const standIn = (): typeof symlink =>
  vi.fn((target: PathLike, path: PathLike) => symlink(target, path))

const windows = (over: Partial<LinkDeps> = {}): Partial<LinkDeps> & Pick<LinkDeps, 'symlink'> => ({
  platform: 'windows',
  symlink: standIn(),
  ...over
})

async function file(path: string, text: string): Promise<string> {
  await writeFile(path, text)
  return path
}

describe('mac', () => {
  it('makes a symbolic link for a folder and for a file, with no type and no journal', async () => {
    const spy = vi.fn((target: PathLike, path: PathLike) => symlink(target, path))
    const deps = { platform: 'mac' as const, symlink: spy }
    await mkdir(join(root, 'shared'))
    const target = await file(join(root, 'settings.json'), '{}')
    await linkShared(join(root, 'shared'), join(root, 'folder'), 'folder', deps)
    await linkShared(target, join(root, 'file'), 'file', deps)
    expect(spy.mock.calls).toEqual([
      [join(root, 'shared'), join(root, 'folder')],
      [target, join(root, 'file')]
    ])
    expect((await lstat(join(root, 'file'))).isSymbolicLink()).toBe(true)
    expect(await readdir(root)).not.toContain(LEDGER)
  })
})

describe('windows, folder', () => {
  it('makes a junction to the absolute target, a relative one read against the link folder', async () => {
    await mkdir(join(root, 'shared'))
    await mkdir(join(root, 'account'))
    const deps = windows()
    await linkShared('../shared', join(root, 'account', 'projects'), 'folder', deps)
    expect(deps.symlink).toHaveBeenCalledWith(
      join(root, 'shared'),
      join(root, 'account', 'projects'),
      'junction'
    )
    expect(await linkState(join(root, 'account', 'projects'), '../shared', 'folder', deps)).toBe(
      'linked'
    )
  })

  it('links to a folder not made yet, judging the drive by its nearest existing parent', async () => {
    const deps = windows()
    await linkShared(join(root, 'cache'), join(root, 'link'), 'folder', deps)
    expect(deps.symlink).toHaveBeenCalledWith(join(root, 'cache'), join(root, 'link'), 'junction')

    await mkdir(join(root, 'account'))
    const network = windows({
      realpathNative: async (path: string) => (path === root ? '\\\\server\\share' : realpath(path))
    })
    await expect(
      linkShared(join(root, 'later', 'cache'), join(root, 'account', 'cache'), 'folder', network)
    ).rejects.toThrow(t('errors.link.network', { path: join(root, 'later', 'cache') }))
  })

  it('counts a link whose target differs only in case as linked; the Mac does not', async () => {
    await mkdir(join(root, 'Shared'))
    await symlink(join(root, 'Shared'), join(root, 'link'))
    const lower = join(root, 'shared')
    expect(await linkState(join(root, 'link'), lower, 'folder', { platform: 'windows' })).toBe(
      'linked'
    )
    expect(await linkState(join(root, 'link'), lower, 'folder', { platform: 'mac' })).toBe('other')
  })

  it('removing the link leaves the target folder and its files', async () => {
    await mkdir(join(root, 'modules'))
    await file(join(root, 'modules', 'package.json'), '{}')
    const deps = windows()
    await linkShared(join(root, 'modules'), join(root, 'node_modules'), 'folder', deps)
    await unlinkShared(join(root, 'node_modules'))
    expect(await readdir(root)).not.toContain('node_modules')
    expect(await readFile(join(root, 'modules', 'package.json'), 'utf8')).toBe('{}')
  })
})

describe('windows, file', () => {
  it('makes a hard link: a write through one name shows in the other, and the journal holds the name', async () => {
    const target = await file(join(root, 'settings.json'), 'one')
    await mkdir(join(root, 'account'))
    const path = join(root, 'account', 'settings.json')
    await linkShared(target, path, 'file', windows())
    await writeFile(path, 'two')
    expect(await readFile(target, 'utf8')).toBe('two')
    expect(await linkedFiles(join(root, 'account'))).toEqual({ 'settings.json': target })
    expect(await linkState(path, target, 'file', windows())).toBe('linked')
  })

  it('a link broken by a rename-save, with different bytes, is kept aside and linked again', async () => {
    const target = await file(join(root, 'CLAUDE.md'), 'set')
    await mkdir(join(root, 'account'))
    const path = join(root, 'account', 'CLAUDE.md')
    await linkShared(target, path, 'file', windows())
    await file(join(root, 'account', 'draft'), 'vendor edit')
    await rename(join(root, 'account', 'draft'), path)

    expect(await linkState(path, target, 'file', windows())).toBe('broken')
    const preserved = await ensureShared(target, path, 'file', windows())
    expect(preserved).toMatch(/[\\/]\.molylab-preserved[\\/]CLAUDE\.md-/)
    expect(await readFile(preserved ?? '', 'utf8')).toBe('vendor edit')
    expect(await readFile(path, 'utf8')).toBe('set')
    expect(await linkState(path, target, 'file', windows())).toBe('linked')
  })

  it('a broken link whose bytes match the target is linked again with nothing kept', async () => {
    const target = await file(join(root, 'CLAUDE.md'), 'same')
    await mkdir(join(root, 'account'))
    const path = join(root, 'account', 'CLAUDE.md')
    await linkShared(target, path, 'file', windows())
    await file(join(root, 'account', 'draft'), 'same')
    await rename(join(root, 'account', 'draft'), path)

    expect(await linkState(path, target, 'file', windows())).toBe('broken')
    expect(await ensureShared(target, path, 'file', windows())).toBeNull()
    expect(await readdir(join(root, 'account'))).not.toContain('.molylab-preserved')
    expect(await linkState(path, target, 'file', windows())).toBe('linked')
  })

  it("leaves a file Moly did not link alone: it is the user's own", async () => {
    const target = await file(join(root, 'AGENTS.md'), 'shared')
    await mkdir(join(root, 'account'))
    const path = await file(join(root, 'account', 'AGENTS.md'), 'mine')
    expect(await linkState(path, target, 'file', windows())).toBe('other')
    expect(await ensureShared(target, path, 'file', windows())).toBeNull()
    expect(await readFile(path, 'utf8')).toBe('mine')
  })

  it('removing the link leaves the target and drops the journal entry', async () => {
    const target = await file(join(root, 'settings.json'), '{}')
    await mkdir(join(root, 'account'))
    const path = join(root, 'account', 'settings.json')
    await linkShared(target, path, 'file', windows())
    expect(await unlinkShared(path)).toBeNull()
    expect(await readFile(target, 'utf8')).toBe('{}')
    expect(await readdir(join(root, 'account'))).toEqual([LEDGER])
    expect(await linkedFiles(join(root, 'account'))).toEqual({})
  })
})

describe('windows, journal', () => {
  it('removing a link broken by a rename-save keeps the diverged copy and drops the journal entry', async () => {
    const target = await file(join(root, 'CLAUDE.md'), 'set')
    await mkdir(join(root, 'account'))
    const path = join(root, 'account', 'CLAUDE.md')
    await linkShared(target, path, 'file', windows())
    await file(join(root, 'account', 'draft'), 'vendor edit')
    await rename(join(root, 'account', 'draft'), path)

    const preserved = await unlinkShared(path)
    expect(await readFile(preserved ?? '', 'utf8')).toBe('vendor edit')
    expect(await readFile(target, 'utf8')).toBe('set')
    expect(await readdir(join(root, 'account'))).not.toContain('CLAUDE.md')
    expect(await linkedFiles(join(root, 'account'))).toEqual({})
  })

  it('a damaged journal is reported, not read as empty', async () => {
    await file(join(root, LEDGER), '{"settings.json": 1}')
    await expect(linkedFiles(root)).rejects.toThrow(
      t('errors.link.journalDamaged', { path: join(root, LEDGER) })
    )
  })
})

describe('windows, refusals', () => {
  it('another volume is refused, naming both ends', async () => {
    const target = await file(join(root, 'settings.json'), '{}')
    const exdev = Object.assign(new Error('cross-device link'), { code: 'EXDEV' })
    const deps = windows({ link: vi.fn().mockRejectedValue(exdev) })
    const path = join(root, 'copy.json')
    const failure = linkShared(target, path, 'file', deps)
    await expect(failure).rejects.toBeInstanceOf(CannotLink)
    await expect(failure).rejects.toMatchObject({
      message: t('errors.link.otherVolume', { path, target })
    })
    expect(await readdir(root)).not.toContain(LEDGER)
  })

  it('a network drive is refused before anything is linked', async () => {
    await mkdir(join(root, 'shared'))
    const deps = windows({
      link: vi.fn(link),
      realpathNative: vi.fn(async (path: string) =>
        path === join(root, 'shared') ? '\\\\server\\share\\x' : path
      )
    })
    for (const kind of ['folder', 'file'] as const) {
      await expect(linkShared(join(root, 'shared'), join(root, kind), kind, deps)).rejects.toThrow(
        t('errors.link.network', { path: join(root, 'shared') })
      )
    }
    expect(deps.symlink).not.toHaveBeenCalled()
    expect(deps.link).not.toHaveBeenCalled()
  })
})
