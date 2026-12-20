import { existsSync } from 'node:fs'
import { sessionWorking } from '../../shared/background'
import { projectLocalMerge } from '../../shared/local-merge'
import { messageOf } from '../../shared/errors'
import type { LocalMergeRefusal } from '../../shared/types'
import type { TaskLock } from '../agents/session-manager'
import { branchTip } from '../git'
import {
  gitPathExists,
  isAncestor,
  uncommittedPaths,
  updateFrom
} from '../orchestrator/local-merge'
import { clashingFiles, localTask, record, type LocalMergeDeps } from './local-merge'

const IDLE_PULL_MS = 60 * 60_000

// Refusals about the folder's own state, which a pull into the task's branch leaves standing.
const FOLDER_REFUSALS: ReadonlySet<LocalMergeRefusal> = new Set([
  'unsaved',
  'detached',
  'notOnTarget'
])

export interface IdlePullFacts {
  working: boolean
  uncommitted: boolean
  mergeOpen: boolean
  // The folder's branch tip is already in the task's branch.
  folderTipInBranch: boolean
}

export function idlePullDue(facts: IdlePullFacts): boolean {
  return !facts.working && !facts.uncommitted && !facts.mergeOpen && !facts.folderTipInBranch
}

// At most once an hour, a task's branch that nobody works in takes in the folder's newer commits, so
// it drifts less between merges. A clash is undone and left to the next merge.
// report gets what failed. stop ends the timer and keeps further tasks from starting; a pull already
// running finishes, and quitting waits for it through the local-merge queue.
export function startIdlePull(d: LocalMergeDeps, report: (message: string) => void): () => void {
  let stopped = false
  const timer = setInterval(() => {
    void pullIdleBranches(d, report, () => stopped)
  }, IDLE_PULL_MS)
  return () => {
    stopped = true
    clearInterval(timer)
  }
}

export async function pullIdleBranches(
  d: LocalMergeDeps,
  report: (message: string) => void,
  stopped: () => boolean
): Promise<void> {
  for (const { id } of d.store.get().tasks) {
    if (stopped()) return
    await d.queue.run(id, () => pullIdle(d, id)).catch((error: unknown) => report(messageOf(error)))
  }
}

async function pullIdle(d: LocalMergeDeps, taskId: string): Promise<void> {
  const task = d.store.get().tasks.find(({ id }) => id === taskId)
  if (!task || !existsSync(task.worktreePath)) return
  // A task given to the orchestrator is its to keep current, and its builder's checks follow its tip.
  if (task.localMerge?.given || projectLocalMerge(d.store.get(), task.projectId) === 'manual')
    return
  const local = await localTask(d, task)
  if (!local) return
  let lock: TaskLock
  try {
    lock = d.sessions.lockTask(taskId, 'localMerge.pulling')
  } catch {
    // The lock refuses only a task that is busy: a session working or starting, files being edited,
    // or the task being deleted or removed. The next hour tries again.
    return
  }
  try {
    const { repoPath, target, env } = local
    const [tip, folderTip] = await Promise.all([
      branchTip(repoPath, task.branch, env),
      branchTip(repoPath, target, env)
    ])
    if (tip === '' || folderTip === '') return
    const due = idlePullDue({
      working: d.store
        .get()
        .sessions.some((session) => session.taskId === taskId && sessionWorking(session)),
      uncommitted: (await uncommittedPaths(task.worktreePath, env)).length > 0,
      mergeOpen: await gitPathExists(task.worktreePath, 'MERGE_HEAD', env),
      folderTipInBranch: await isAncestor(repoPath, folderTip, tip, env)
    })
    if (!due) return
    // Read in memory, so a clash that persists does not write conflict markers into the worktree every hour.
    if ((await clashingFiles(repoPath, task.branch, target, env)).length > 0) return
    if ((await updateFrom(task.worktreePath, folderTip, env)).kind !== 'updated') return
    const moved = await branchTip(repoPath, task.branch, env)
    // What was put off or tried at the old tip stays so at the new one: the pull is not new work.
    record(d, taskId, (kept) => {
      if (kept.notNowAt === tip) kept.notNowAt = moved
      if (kept.triedAt === tip) kept.triedAt = moved
      if (kept.refused?.tip === tip && FOLDER_REFUSALS.has(kept.refused.kind))
        kept.refused.tip = moved
    })
  } finally {
    lock.unlock()
  }
}
