import { existsSync } from 'node:fs'
import type { TaskReality } from '../../shared/orchestrator/reconcile'
import { builderIsAlive } from '../../shared/orchestrator/reconcile'
import type { OrchestratorTask } from '../../shared/orchestrator/state'
import type { AppState } from '../../shared/types'
import { defaultBranchOf } from '../finish/merge-policy'
import { branchTip, git } from '../git'
import { nothingToMerge } from './flow'
import { readUnchangedWork } from './local-merge'

// Reads each task's worktree, branch and builder as they are now. Git on this Mac only.
export async function readReality(
  state: AppState,
  repoPath: string,
  tasks: readonly OrchestratorTask[],
  env: NodeJS.ProcessEnv
): Promise<Map<string, TaskReality>> {
  const reality = new Map<string, TaskReality>()
  for (const task of tasks) {
    const molyTask = state.tasks.find(({ id }) => id === task.molyTaskId)
    if (!molyTask) {
      reality.set(task.id, {
        worktree: false,
        branch: false,
        unchanged: false,
        inMain: false,
        builderAlive: false,
        checkersAlive: false
      })
      continue
    }
    const tip = await branchTip(repoPath, molyTask.branch, env)
    // A branch still at its starting commit is trivially in main, so it only counts once it moved.
    const inMain =
      tip !== '' &&
      tip !== molyTask.baseCommit &&
      (
        await git(
          repoPath,
          ['rev-list', '--count', tip, `^refs/heads/${defaultBranchOf(molyTask.baseRef)}`],
          env
        )
      ).trim() === '0'
    const worktree = existsSync(molyTask.worktreePath)
    // Git is read for this only where reconciling asks for it.
    const unchanged =
      task.step === 'ready' &&
      !worktree &&
      nothingToMerge(await readUnchangedWork(repoPath, molyTask, task, tasks, env))
    reality.set(task.id, {
      worktree,
      branch: tip !== '',
      unchanged,
      inMain,
      builderAlive: builderIsAlive(state, molyTask.builderSessionId),
      checkersAlive: state.sessions.some(
        (session) =>
          session.checker && session.taskId === molyTask.id && builderIsAlive(state, session.id)
      )
    })
  }
  return reality
}
