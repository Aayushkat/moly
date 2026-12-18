import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { removeFolder } from './busy-file'
import { git, gitFailureReason } from './git'

// Runs work in a detached copy of the commit in a new temporary folder, and removes the copy
// whether the work finished, failed or was stopped. failed words why the copy could not be made.
export async function inTemporaryWorktree<T>(
  o: {
    repoPath: string
    commit: string
    env: NodeJS.ProcessEnv
    prefix: string
    failed: (reason: string) => string
  },
  work: (worktree: string) => Promise<T>
): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), o.prefix))
  const worktree = join(root, 'tree')
  try {
    try {
      await git(o.repoPath, ['worktree', 'add', '--detach', worktree, o.commit], o.env)
    } catch (error) {
      throw new Error(o.failed(gitFailureReason(error)), { cause: error })
    }
    return await work(worktree)
  } finally {
    await removeWorktree(o.repoPath, root, o.env)
  }
}

// Removing the folder and pruning drops the copy however far its setup got. A failed cleanup is
// logged: it must not replace the work's own outcome.
async function removeWorktree(
  repoPath: string,
  root: string,
  env: NodeJS.ProcessEnv
): Promise<void> {
  try {
    await removeFolder(root)
    await git(repoPath, ['worktree', 'prune'], env)
  } catch (error) {
    console.error('Removing a temporary copy of the project failed', error)
  }
}
