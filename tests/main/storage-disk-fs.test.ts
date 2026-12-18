import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { diskFs } from '../../src/main/storage/disk-fs'
import { measureStorage } from '../../src/main/storage/measure'

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'moly-storage-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

it('measures real folders by disk space and does not follow links', async () => {
  await mkdir(join(root, 'a', 'b'), { recursive: true })
  await writeFile(join(root, 'a', 'b', 'big.bin'), Buffer.alloc(100_000))
  await mkdir(join(root, 'elsewhere'))
  await writeFile(join(root, 'elsewhere', 'huge.bin'), Buffer.alloc(1_000_000))
  await symlink(join(root, 'elsewhere'), join(root, 'a', 'link'))
  const folders = {
    worktrees: [join(root, 'a')],
    chats: [join(root, 'missing')],
    checkpoints: [],
    claudeProjects: [],
    codexSessions: []
  }
  const { bytes } = await measureStorage(diskFs, folders)
  expect(bytes.worktrees).toBeGreaterThanOrEqual(100_000)
  expect(bytes.worktrees).toBeLessThan(200_000)
  expect(bytes.chats).toBe(0)
})

it('lists a link as a link and a file with when it last changed', async () => {
  await writeFile(join(root, 'chat.jsonl'), 'x')
  await utimes(join(root, 'chat.jsonl'), new Date('2026-01-01'), new Date('2026-01-02'))
  await symlink(join(root, 'chat.jsonl'), join(root, 'link'))
  await mkdir(join(root, 'folder'))
  const entries = await diskFs.entries(root)
  expect(entries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: 'chat.jsonl',
        kind: 'file',
        modifiedMs: Date.parse('2026-01-02')
      }),
      expect.objectContaining({ name: 'link', kind: 'link' }),
      { name: 'folder', kind: 'dir' }
    ])
  )
})
