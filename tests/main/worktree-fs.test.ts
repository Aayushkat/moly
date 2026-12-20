import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
  chmod,
  rename,
  realpath,
  open,
  appendFile,
  link
} from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readPackageFile,
  readBoundedInWorktree,
  readInWorktree,
  stageInWorktree,
  stateInWorktree,
  writeAtomicInWorktree
} from '../../src/main/worktree-fs'
import { t } from '../../src/renderer/src/strings/t'
import { onMac } from '../fixtures/platform'
import { expectMode, linkFolder } from '../fixtures/fs'

const system = vi.hoisted(() => ({ platform: 'mac' as 'mac' | 'windows' }))
vi.mock('../../src/main/platform', () => ({
  get platform() {
    return system.platform
  }
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    rename: vi.fn(actual.rename),
    realpath: vi.fn(actual.realpath),
    open: vi.fn(actual.open),
    symlink: vi.fn(actual.symlink)
  }
})

describe('worktree-fs', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'worktree-fs-'))
    await mkdir(join(root, 'tree'))
  })
  afterEach(async () => {
    vi.clearAllMocks()
    system.platform = 'mac'
    await rm(root, { recursive: true, force: true })
  })
  it('on windows refuses a link to a folder among the ancestors', async () => {
    system.platform = 'windows'
    const tree = join(root, 'tree')
    await mkdir(join(root, 'outside'))
    await writeFile(join(root, 'outside/file'), 'outside')
    // A symbolic link to a folder stands in for a junction: Node reports both as links.
    await mkdir(join(tree, 'a'))
    await linkFolder(join(root, 'outside'), join(tree, 'a/link'))
    await expect(readInWorktree(tree, 'a/link/file')).rejects.toThrow(t('checkpoint.unsafePath'))
    await expect(
      writeAtomicInWorktree(tree, 'a/link/file', Buffer.from('bad'), 0o644)
    ).rejects.toThrow(t('checkpoint.unsafePath'))
    expect(await readFile(join(root, 'outside/file'), 'utf8')).toBe('outside')
  })
  it('on windows writes a file without setting its mode', async () => {
    system.platform = 'windows'
    const tree = join(root, 'tree')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    const chmods = vi.fn()
    vi.mocked(open).mockImplementationOnce(async (...args) => {
      const handle = await actual.open(...args)
      vi.spyOn(handle, 'chmod').mockImplementation(chmods)
      return handle
    })
    await writeAtomicInWorktree(tree, 'a', Buffer.from('content'), 0o755)
    expect(await readInWorktree(tree, 'a')).toEqual(Buffer.from('content'))
    expect(chmods).not.toHaveBeenCalled()
  })
  it('a read given an aborted signal stops', async () => {
    const tree = join(root, 'tree')
    await writeAtomicInWorktree(tree, 'a', Buffer.from('content'), 0o644)
    await expect(readInWorktree(tree, 'a', AbortSignal.abort())).rejects.toThrow()
  })
  it('on windows a link refused for lack of Developer Mode says how to allow it', async () => {
    system.platform = 'windows'
    const tree = join(root, 'tree')
    const denied = Object.assign(new Error('operation not permitted'), { code: 'EPERM' })
    vi.mocked(symlink).mockRejectedValueOnce(denied)
    await expect(stageInWorktree(tree, 'link', { target: 'README.md' })).rejects.toThrow(
      t('checkpoint.linkNotAllowed', { path: 'link' })
    )
    expect(await readdir(tree)).toEqual([])
  })
  it('refuses a parent swapped for an outside symlink after the first check', async () => {
    const tree = join(root, 'tree')
    await mkdir(join(tree, 'src'))
    await writeFile(join(tree, 'src/a.ts'), 'inside')
    expect(await readInWorktree(tree, 'src/a.ts')).toEqual(Buffer.from('inside'))
    await rm(join(tree, 'src'), { recursive: true })
    await mkdir(join(root, 'outside'))
    await writeFile(join(root, 'outside/a.ts'), 'outside')
    await linkFolder(join(root, 'outside'), join(tree, 'src'))
    await expect(readInWorktree(tree, 'src/a.ts')).rejects.toThrow()
    await expect(
      writeAtomicInWorktree(tree, 'src/a.ts', Buffer.from('bad'), 0o644)
    ).rejects.toThrow()
    expect(await readFile(join(root, 'outside/a.ts'), 'utf8')).toBe('outside')
  })
  it('rechecks the parent when it changes during path validation', async () => {
    const tree = join(root, 'tree')
    await mkdir(join(tree, 'src'))
    await writeFile(join(tree, 'src/file'), 'inside')
    await mkdir(join(root, 'outside'))
    await writeFile(join(root, 'outside/file'), 'outside')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    let swapped = false
    vi.mocked(realpath).mockImplementation(async (path) => {
      const result = await actual.realpath(path)
      if (!swapped && String(path).endsWith('/src')) {
        swapped = true
        await actual.rename(join(tree, 'src'), join(tree, 'saved'))
        await linkFolder(join(root, 'outside'), join(tree, 'src'))
      }
      return result
    })
    try {
      await expect(readInWorktree(tree, 'src/file')).rejects.toThrow()
    } finally {
      vi.mocked(realpath).mockImplementation(actual.realpath)
    }
  })
  it.runIf(process.platform === 'darwin')(
    'reads through a directory git spells in another case',
    async () => {
      const tree = join(root, 'tree')
      await mkdir(join(tree, 'src'))
      await writeFile(join(tree, 'src/a'), 'inside')
      expect(await readInWorktree(tree, 'Src/a')).toEqual(Buffer.from('inside'))
    }
  )
  it('refuses a file opened through a parent swapped out and back', async () => {
    const tree = join(root, 'tree')
    await mkdir(join(tree, 'src'))
    await writeFile(join(tree, 'src/file'), 'inside')
    await mkdir(join(root, 'outside'))
    await writeFile(join(root, 'outside/file'), 'outside')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    let calls = 0
    vi.mocked(realpath).mockImplementation(async (path) => {
      const call = ++calls
      if (call === 4) {
        await rm(join(tree, 'src'))
        await actual.rename(join(tree, 'saved'), join(tree, 'src'))
      }
      const result = await actual.realpath(path)
      if (call === 3) {
        await actual.rename(join(tree, 'src'), join(tree, 'saved'))
        await linkFolder(join(root, 'outside'), join(tree, 'src'))
      }
      return result
    })
    try {
      await expect(readInWorktree(tree, 'src/file')).rejects.toThrow()
    } finally {
      vi.mocked(realpath).mockImplementation(actual.realpath)
    }
  })
  it('writes raw bytes and mode, creates parents and cleans up on failure', async () => {
    const tree = join(root, 'tree')
    await writeAtomicInWorktree(tree, 'src/a', Buffer.from([0, 255, 13, 10]), 0o755)
    expect(await readInWorktree(tree, 'src/a')).toEqual(Buffer.from([0, 255, 13, 10]))
    await expectMode(join(tree, 'src/a'), 0o755)
    await mkdir(join(tree, 'blocked'))
    await expect(
      writeAtomicInWorktree(tree, 'blocked', Buffer.from('bad'), 0o644)
    ).rejects.toThrow()
    expect((await readdir(tree)).sort()).toEqual(['blocked', 'src'])
    await chmod(join(tree, 'src/a'), 0o644)
    expect(await stateInWorktree(tree, 'src/a')).toMatchObject({ type: 'file', mode: 0o644 })
  })
  it("refuses another name for the folder's .git entry", async () => {
    const tree = join(root, 'tree')
    await writeFile(join(tree, '.git'), 'gitdir: elsewhere\n')
    await link(join(tree, '.git'), join(tree, 'GI5B2F~1'))
    await expect(
      writeAtomicInWorktree(tree, 'GI5B2F~1', Buffer.from('gitdir: x\n'), 0o644)
    ).rejects.toThrow()
    expect(await readFile(join(tree, '.git'), 'utf8')).toBe('gitdir: elsewhere\n')
    await writeAtomicInWorktree(tree, 'notes', Buffer.from('ok'), 0o644)
    expect(await readFile(join(tree, 'notes'), 'utf8')).toBe('ok')
  })
  it('removes the staged file when an atomic rename fails', async () => {
    const tree = join(root, 'tree')
    await writeFile(join(tree, 'file'), 'original')
    vi.mocked(rename).mockRejectedValueOnce(new Error('rename failed'))
    await expect(
      writeAtomicInWorktree(tree, 'file', Buffer.from('replacement'), 0o755)
    ).rejects.toThrow('rename failed')
    expect(await readFile(join(tree, 'file'), 'utf8')).toBe('original')
    expect(await readdir(tree)).toEqual(['file'])
  })
  it.runIf(onMac)(
    'rejects traversal and final symlinks for file access, but returns symlink state',
    async () => {
      const tree = join(root, 'tree')
      await symlink('../outside', join(tree, 'link'))
      expect(await stateInWorktree(tree, 'link')).toEqual({ type: 'symlink', target: '../outside' })
      await expect(readInWorktree(tree, 'link')).rejects.toThrow(t('checkpoint.unsafePath'))
      await expect(readInWorktree(tree, '../outside')).rejects.toThrow()
      expect(await readInWorktree(tree, 'missing/file')).toBeNull()
    }
  )
  it('a bounded read refuses a file over the limit, by its size or by what it grew to while read', async () => {
    const tree = join(root, 'tree')
    await writeFile(join(tree, 'small'), 'four')
    await writeFile(join(tree, 'big'), 'x'.repeat(5))
    expect(await readBoundedInWorktree(tree, 'small', 4)).toEqual(Buffer.from('four'))
    expect(await readBoundedInWorktree(tree, 'big', 4)).toBe('tooLarge')
    expect(await readBoundedInWorktree(tree, 'missing', 4)).toBeNull()
    await expect(readBoundedInWorktree(tree, '../outside', 4)).rejects.toThrow()

    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(open).mockImplementationOnce(async (path, flags) => {
      const handle = await actual.open(path, flags)
      const opened = await handle.stat({ bigint: true })
      vi.spyOn(handle, 'stat').mockImplementationOnce(async () => {
        await appendFile(join(tree, 'small'), 'grown')
        return opened
      })
      return handle
    })
    expect(await readBoundedInWorktree(tree, 'small', 4)).toBe('tooLarge')
  })
})

describe('readPackageFile', () => {
  let root: string
  let tree: string
  const read = (
    dir: string,
    pkg: string,
    rel: string,
    maxBytes = 1024
  ): Promise<Buffer | 'tooLarge' | null> => readPackageFile(tree, dir, pkg, rel, { maxBytes })
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'package-read-')))
    tree = join(root, 'tree')
    await mkdir(join(tree, 'node_modules/palette'), { recursive: true })
    await writeFile(join(tree, 'node_modules/palette/package.json'), '{"style":"theme.css"}')
    await writeFile(join(tree, 'node_modules/palette/theme.css'), '@theme {}')
    await mkdir(join(root, 'outside'))
    await writeFile(join(root, 'outside/secret.css'), 'secret')
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })
  it('reads the manifest and CSS of a package in the worktree', async () => {
    expect(await read('', 'palette', 'package.json')).toEqual(Buffer.from('{"style":"theme.css"}'))
    expect(await read('', 'palette', './theme.css')).toEqual(Buffer.from('@theme {}'))
    expect(await read('', 'palette', 'missing.css')).toBeNull()
    expect(await read('', 'absent', 'package.json')).toBeNull()
  })
  it('follows a symlinked node_modules and a store-linked package outside the worktree', async () => {
    await rm(join(tree, 'node_modules'), { recursive: true })
    await mkdir(join(root, 'shared/palette'), { recursive: true })
    await writeFile(join(root, 'shared/palette/index.css'), 'linked')
    await linkFolder(join(root, 'shared'), join(tree, 'node_modules'))
    expect(await read('', 'palette', 'index.css')).toEqual(Buffer.from('linked'))

    await mkdir(join(tree, 'app/node_modules/@scope'), { recursive: true })
    await mkdir(join(root, 'store/@scope+kit@1/node_modules/@scope/kit'), { recursive: true })
    await writeFile(join(root, 'store/@scope+kit@1/node_modules/@scope/kit/kit.css'), 'stored')
    await linkFolder(
      join(root, 'store/@scope+kit@1/node_modules/@scope/kit'),
      join(tree, 'app/node_modules/@scope/kit')
    )
    expect(await read('app', '@scope/kit', 'kit.css')).toEqual(Buffer.from('stored'))
  })
  it('refuses names and paths that leave the package or are not package.json or CSS', async () => {
    for (const rel of ['../palette/theme.css', '/etc/hosts.css', 'a\0.css', 'index.js', ''])
      await expect(read('', 'palette', rel), rel).rejects.toThrow()
    for (const pkg of ['..', '../outside', 'a/b', '@scope', '@scope/../x', ''])
      await expect(read('', pkg, 'package.json'), pkg).rejects.toThrow()
    await expect(read('..', 'palette', 'package.json')).rejects.toThrow()
    await linkFolder(join(root, 'outside'), join(tree, 'linked'))
    await expect(read('linked', 'palette', 'package.json')).rejects.toThrow()
  })
  it.runIf(onMac)(
    'refuses links out of the package, special files and oversized files',
    async () => {
      const pkg = join(tree, 'node_modules/palette')
      await symlink(join(root, 'outside/secret.css'), join(pkg, 'link.css'))
      await expect(read('', 'palette', 'link.css')).rejects.toThrow()
      await symlink(join(root, 'outside'), join(pkg, 'sub'))
      await expect(read('', 'palette', 'sub/secret.css')).rejects.toThrow()
      execFileSync('mkfifo', [join(pkg, 'pipe.css')])
      await expect(read('', 'palette', 'pipe.css')).rejects.toThrow()
      await writeFile(join(pkg, 'big.css'), 'x'.repeat(2048))
      expect(await read('', 'palette', 'big.css')).toBe('tooLarge')
      await writeFile(join(tree, 'node_modules/plain'), 'not a directory')
      await expect(read('', 'plain', 'package.json')).rejects.toThrow()
    }
  )
})
