import { expect, it, vi } from 'vitest'
import {
  checkProjectFolder,
  createProjectFolder,
  projectNameError
} from '../../src/main/project-folder'
import { createProjectRepo } from '../../src/main/git'
import { t } from '../../src/renderer/src/strings/t'
import { rmdir } from 'node:fs/promises'

vi.mock('../../src/main/git', () => ({ createProjectRepo: vi.fn() }))
vi.mock('node:fs/promises', () => ({
  realpath: async (path: string) => path,
  stat: async () => ({ isDirectory: () => true }),
  lstat: async () => {
    throw Object.assign(new Error('missing'), { code: 'ENOENT' })
  },
  mkdir: async () => {},
  rmdir: vi.fn()
}))
it('retains the git error, its original cause, and the rollback error', async () => {
  const original = new Error('git failed')
  const git = new Error('initial commit failed', { cause: original })
  const rollback = new Error('folder removal failed')
  vi.mocked(createProjectRepo).mockRejectedValueOnce(git)
  vi.mocked(rmdir).mockRejectedValueOnce(rollback)
  const result = createProjectFolder('/parent', 'project', {})
  await expect(result).rejects.toMatchObject({
    message: git.message,
    errors: [git, rollback],
    cause: rollback
  })
  expect(git.cause).toBe(original)
})

it.each(['.git', '.GIT', '.Git', '.gIt'])(
  'refuses git metadata folder %s before creating a repository',
  async (name) => {
    vi.mocked(createProjectRepo).mockClear()
    expect(projectNameError(name)).toBe(t('project.reservedName'))
    await expect(createProjectFolder('/parent', name, {})).rejects.toThrow(
      t('project.reservedName')
    )
  }
)

it('refuses a device namespace folder on windows and not on mac', async () => {
  const folder = '\\\\?\\C:\\Projects'
  expect(await checkProjectFolder(folder, 'project', 'windows')).toEqual({
    repoPath: '',
    error: t('project.unsupportedPath')
  })
  expect((await checkProjectFolder(folder, 'project', 'mac')).error).toBeNull()
})
