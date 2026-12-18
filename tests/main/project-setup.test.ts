import { mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { linkMainModules } from '../../src/main/orchestrator/project-setup'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, realpath: vi.fn(actual.realpath) }
})
vi.mock('../../src/main/platform', () => ({ platform: 'windows' }))

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'project-setup-'))
})
afterEach(async () => {
  vi.mocked(realpath).mockReset()
  await rm(root, { recursive: true, force: true })
})

it('on Windows a main folder on a network drive is not linked, so the worktree installs its own', async () => {
  const repo = join(root, 'repo')
  const worktree = join(root, 'worktree')
  await mkdir(join(repo, 'node_modules'), { recursive: true })
  await mkdir(worktree)
  vi.mocked(realpath).mockResolvedValue('\\\\server\\share\\repo\\node_modules')

  expect(await linkMainModules(repo, worktree, {})).toBe(false)
  expect(await readdir(worktree)).toEqual([])
})
