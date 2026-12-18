import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import { withTilde } from '../../shared/home-path'
import type { Platform } from '../../shared/platform'
import type { AdviceAges, FreeKind } from '../../shared/storage'
import type { AppState } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { removeFolder } from '../busy-file'
import { atPath, deleteFailed, NO_FOLDER, unlessCode } from '../errno'
import { below } from '../path-check'
import {
  chatLogId,
  deadCheckpoints,
  olderThan,
  removableByMerge,
  restingTask,
  shownSessionIds,
  type AdviceFolders
} from './advice'

export interface FreeDeps {
  state: () => AppState
  live: () => ReadonlySet<string>
  now: () => number
  folders: AdviceFolders
  // Moves an item to the system's Trash or Recycle Bin; a refusal names the item.
  trash: (path: string) => Promise<unknown>
  home: string
  platform: Platform
  // The worktree removal the Idle page uses: it refuses uncommitted files and unpushed commits.
  removeWorktree: (taskId: string) => Promise<{ removed: boolean; reason?: string }>
  withTaskWrite: <T>(taskId: string, fn: () => Promise<T>) => Promise<T>
  packagesFreed: (taskId: string) => void
}

const changed = (): Error => new Error(t('storage.changed'))

async function realFolder(path: string): Promise<string> {
  const real = await unlessCode(NO_FOLDER, null, realpath(path))
  if (real === null) throw changed()
  return real
}

function resting(d: FreeDeps, taskId: string, days: number): ReturnType<typeof restingTask> {
  return restingTask(
    { state: d.state(), live: d.live(), now: d.now(), folders: d.folders },
    taskId,
    days
  )
}

async function freeWorktree(d: FreeDeps, taskId: string, ages: AdviceAges): Promise<string> {
  const task = resting(d, taskId, ages.worktrees)
  if (!task || !removableByMerge(d.state(), task)) throw changed()
  const { removed, reason } = await d.removeWorktree(taskId)
  if (!removed) throw new Error(reason ?? t('storage.changed'))
  return t('storage.went.worktrees', { title: task.title })
}

function freePackages(d: FreeDeps, taskId: string, ages: AdviceAges): Promise<string> {
  return d.withTaskWrite(taskId, async () => {
    const task = resting(d, taskId, ages.packages)
    if (!task) throw changed()
    const worktree = await realFolder(task.worktreePath)
    if (!below(worktree, await realFolder(d.folders.worktrees))) throw changed()
    const modules = join(worktree, 'node_modules')
    const entry = await unlessCode(NO_FOLDER, null, lstat(modules))
    if (!entry?.isDirectory()) throw changed()
    await atPath(modules, removeFolder(modules), deleteFailed)
    d.packagesFreed(taskId)
    return t('storage.went.packages', { title: task.title })
  })
}

// The log's folder must be the real one below Moly's folder, so no link leads out of it.
async function freeChat(d: FreeDeps, path: string, ages: AdviceAges): Promise<string> {
  const id = chatLogId(d.folders, path)
  if (id === null || shownSessionIds(d.state()).has(id)) throw changed()
  const root = below(path, d.folders.accounts) ? d.folders.accounts : d.folders.spaces
  const folder = await realFolder(dirname(path))
  if (folder !== join(await realFolder(root), relative(root, dirname(path)))) throw changed()
  const file = join(folder, basename(path))
  const entry = await unlessCode(NO_FOLDER, null, lstat(file))
  if (!entry?.isFile() || !olderThan(d.now(), entry.mtimeMs, ages.chats)) throw changed()
  await d.trash(file)
  return withTilde(path, d.home, d.platform)
}

// A task still on the board can start a chat that writes rewind points here, so its writes wait.
function freeCheckpoints(d: FreeDeps, path: string): Promise<string> {
  const taskId = basename(path)
  if (dirname(path) !== d.folders.checkpoints) return Promise.reject(changed())
  const move = async (): Promise<string> => {
    if (!deadCheckpoints(d.state(), taskId)) throw changed()
    const entry = await unlessCode(NO_FOLDER, null, lstat(path))
    if (!entry?.isDirectory()) throw changed()
    await d.trash(path)
    return withTilde(path, d.home, d.platform)
  }
  return d.state().tasks.some(({ id }) => id === taskId) ? d.withTaskWrite(taskId, move) : move()
}

// Each target is checked again against the state and disk as they are now, since they may have
// changed after the advice was built; a target that no longer qualifies is kept.
export function freeTarget(
  d: FreeDeps,
  kind: FreeKind,
  id: string,
  ages: AdviceAges
): Promise<string> {
  if (kind === 'worktrees') return freeWorktree(d, id, ages)
  if (kind === 'packages') return freePackages(d, id, ages)
  if (kind === 'chats') return freeChat(d, id, ages)
  return freeCheckpoints(d, id)
}
