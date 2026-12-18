import type { AppState, Task } from '../../shared/types'
import { byId } from '../../shared/by-id'
import { readPr } from '../finish/cleanup'
import { branchTip, git } from '../git'
import type { BranchFacts } from './advice'
import { splitLines } from '../../shared/lines'

// The same facts the worktree removal checks. Without a GitHub login nothing is known, so nothing
// is advised: gh would otherwise use the Mac-wide login.
export async function branchFacts(
  state: AppState,
  task: Task,
  env: NodeJS.ProcessEnv
): Promise<BranchFacts | null> {
  if (!env['GH_TOKEN']) return null
  const { repoPath } = byId(state.projects, task.projectId, 'project')
  const status = await git(
    task.worktreePath,
    ['status', '--porcelain', '--untracked-files=all'],
    env
  )
  const pr = await readPr(task, env, repoPath)
  return {
    tip: (await branchTip(repoPath, task.branch, env)) || null,
    pr: pr && { state: pr.state, head: pr.headRefOid },
    uncommitted: splitLines(status).filter(Boolean).length
  }
}
