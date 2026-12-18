import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { byId } from '../../shared/by-id'
import {
  hasOrchestrator,
  hideLocalMergeOnTurnStart,
  localMergeToHide,
  localMergeBar,
  localMergeTask,
  mergesOwnWork,
  offersLocalMerge,
  projectLocalMerge,
  queuePlace,
  turnEndAction,
  endedCleanly
} from '../../shared/local-merge'
import { sessionWorking } from '../../shared/background'
import type { HandOverWay } from '../../shared/orchestrator/hand-over'
import { folderRefusal } from '../../shared/orchestrator/merging'
import type { LocalMergeBar, LocalMergeRecord, Session, Task, TurnEnd } from '../../shared/types'
import { messageOf } from '../../shared/errors'
import { t, tEnglish } from '../../renderer/src/strings/t'
import type { SessionManager, TaskLock } from '../agents/session-manager'
import {
  branchTip,
  exitedWith,
  git,
  gitBytes,
  gitFailureReason,
  gitOutputOf,
  hasRemote
} from '../git'
import { pathList, porcelainPaths } from '../../shared/git-paths'
import { acceptRefusal } from '../orchestrator/flow'
import { splitLines } from '../../shared/lines'
import {
  mergeIntoFolder,
  readAcceptFacts,
  readUndoFacts,
  takeOut
} from '../orchestrator/local-merge'
import type { Orchestrators } from '../orchestrator/orchestrators'
import type { KeyedQueue } from '../keyed-queue'
import type { StateStore } from '../store'
import { defaultBranchOf } from './merge-policy'

// Git on this Mac only: a session's branch merges into the default branch the project folder is on,
// and nothing is pushed. The worktree stays, so the session can go on working.

export interface LocalMergeDeps {
  store: Pick<StateStore, 'get' | 'update'>
  sessions: Pick<SessionManager, 'lockTask' | 'sendPrompt' | 'transition'>
  orchestrators: Pick<Orchestrators, 'get'>
  // Gives the commit one session's work was taken from, or null when the whole branch went.
  handOver: (sessionId: string, way: HandOverWay, built: boolean) => Promise<string | null>
  gitEnv: (projectId: string) => Promise<NodeJS.ProcessEnv>
  // Problems after a merge was made, which must not undo it, and those of a turn end's own step.
  report: (message: string) => void
  // By task: a merge, an Undo or a hand-over waits for the one before it, so a turn end that comes
  // during a merge finds it made instead of making it twice.
  queue: KeyedQueue
}

interface LocalTask {
  task: Task
  repoPath: string
  target: string
  env: NodeJS.ProcessEnv
}

type LocalFacts = Awaited<ReturnType<typeof readAcceptFacts>> & { inFolder: boolean }

// Null where the session's work is not offered: see offersLocalMerge and localTask.
async function readOffered(
  d: LocalMergeDeps,
  session: Session
): Promise<{ local: LocalTask; facts: LocalFacts } | null> {
  const state = d.store.get()
  const task = byId(state.tasks, session.taskId, 'task')
  if (!offersLocalMerge(state, session) || !existsSync(task.worktreePath)) return null
  const local = await localTask(d, task)
  if (!local) return null
  const facts = await readAcceptFacts(local.repoPath, task, local.target, local.env)
  return { local, facts: { ...facts, inFolder: facts.ahead > 0 && (await workInFolder(local)) } }
}

// Through the task's queue, so a bar read while a turn end merges shows the merge, not the question.
export function readLocalMerge(d: LocalMergeDeps, sessionId: string): Promise<LocalMergeBar> {
  const session = byId(d.store.get().sessions, sessionId, 'session')
  return d.queue.run(session.taskId, () => readBar(d, session))
}

async function readBar(d: LocalMergeDeps, session: Session): Promise<LocalMergeBar> {
  const offered = await readOffered(d, session)
  if (!offered) return { kind: 'none' }
  const state = d.store.get()
  const { task } = offered.local
  const { facts } = offered
  return localMergeBar(
    session.id,
    projectLocalMerge(state, task.projectId),
    {
      tip: facts.tip,
      ahead: facts.ahead,
      inFolder: facts.inFolder,
      targetTip: facts.targetTip,
      mainDirty: facts.mainDirty,
      orchestrator: hasOrchestrator(state, task.projectId),
      queuePlace: queuePlace(d.orchestrators.get(task.projectId), task.id)
    },
    task.localMerge
  )
}

// Merges only cleanly: unsaved changes in the folder or a clash with its newer changes are recorded
// for the bar with nothing changed. always: the project merges on its own from now on.
export function mergeIntoLocal(
  d: LocalMergeDeps,
  sessionId: string,
  always: boolean
): Promise<void> {
  const { taskId } = byId(d.store.get().sessions, sessionId, 'session')
  return d.queue.run(taskId, async () => {
    const local = await offeredTask(d, taskId)
    if (always)
      d.store.update((draft) => {
        byId(draft.projects, local.task.projectId, 'project').overrides.localMerge = 'merge'
      })
    await mergeTask(d, local, lockMerge(d, taskId), sessionId)
  })
}

function lockMerge(d: LocalMergeDeps, taskId: string): TaskLock {
  return d.sessions.lockTask(taskId, 'localMerge.locked')
}

async function mergeTask(
  d: LocalMergeDeps,
  { task, repoPath, target, env }: LocalTask,
  lock: TaskLock,
  sessionId: string
): Promise<void> {
  const taskId = task.id
  try {
    const facts = await readAcceptFacts(repoPath, task, target, env)
    record(d, taskId, (local) => {
      local.triedAt = facts.tip
    })
    if (facts.mainDirty) {
      const files = await unsavedFiles(repoPath, env)
      record(d, taskId, (local) => {
        local.refused = { kind: 'unsaved', files, tip: facts.tip }
      })
      return
    }
    const refusal = acceptRefusal(facts, 'main', 'localMerge.refused')
    if (refusal) throw new Error(refusal)
    const clashing = await clashingFiles(repoPath, task.branch, target, env)
    if (clashing.length > 0) {
      refuseClash(d, taskId, clashing, facts.tip)
      return
    }
    const merged = await mergeIntoFolder(repoPath, task.branch, target, env, d.report)
    // The folder moved on after the clash check and git's own merge conflicted: check again.
    if (merged.kind === 'conflict') {
      refuseClash(d, taskId, await clashingFiles(repoPath, task.branch, target, env), facts.tip)
      return
    }
    if (merged.kind === 'in-the-way')
      throw new Error(
        t('localMerge.refused.untrackedDiffer', {
          branch: task.branch,
          paths: pathList(merged.differing)
        })
      )
    const { commit } = merged
    // Read from the merge itself: the folder's branch or the session's may have moved since the facts.
    const [before, tip] = splitLines(
      await git(repoPath, ['rev-parse', `${commit}^1`, `${commit}^2`], env)
    )
    record(d, taskId, (local) => {
      local.merge = { before, commit, tip, sessionId }
      delete local.refused
      delete local.notNowAt
    })
  } finally {
    lock.unlock()
  }
}

// Puts the default branch back on its commit from before the merge, only while it still stands at
// the merge. The branch keeps whatever the session committed since.
export function undoLocalMerge(d: LocalMergeDeps, taskId: string): Promise<void> {
  return d.queue.run(taskId, () => undoMerge(d, taskId))
}

async function undoMerge(d: LocalMergeDeps, taskId: string): Promise<void> {
  const { task, repoPath, target, env } = await offeredTask(d, taskId)
  const merge = task.localMerge?.merge
  if (!merge) throw new Error(t('localMerge.undo.none'))
  const lock = d.sessions.lockTask(taskId, 'localMerge.locked')
  try {
    const taskMerge = { ...merge, branch: task.branch, target, by: 'author' as const }
    const facts = await readUndoFacts(repoPath, taskMerge, env)
    const refusal = folderRefusal(facts, target, 'localMerge.undo.refused')
    if (refusal) throw new Error(refusal)
    if (facts.targetTip !== merge.commit) throw new Error(t('localMerge.undo.moved', { target }))
    try {
      await takeOut(repoPath, taskMerge, 'restore', env)
    } catch (error) {
      throw new Error(t('localMerge.undo.failed', { target, reason: gitFailureReason(error) }), {
        cause: error
      })
    }
    record(d, taskId, (local) => {
      delete local.merge
    })
  } finally {
    lock.unlock()
  }
}

export function hideLocalMerge(d: LocalMergeDeps, taskId: string): Promise<void> {
  return d.queue.run(taskId, async () => {
    const merge = byId(d.store.get().tasks, taskId, 'task').localMerge?.merge
    if (!merge || merge.hidden) return
    record(d, taskId, (local) => {
      if (local.merge) local.merge.hidden = true
    })
  })
}

export async function notNowLocalMerge(d: LocalMergeDeps, taskId: string): Promise<void> {
  const { task, repoPath, env } = await offeredTask(d, taskId)
  const tip = await branchTip(repoPath, task.branch, env)
  record(d, taskId, (local) => {
    local.notNowAt = tip
  })
}

// The hand-over dialog's choice, from wherever it was opened.
export function handToOrchestrator(
  d: LocalMergeDeps,
  sessionId: string,
  way: HandOverWay,
  built: boolean
): Promise<void> {
  const { taskId } = byId(d.store.get().sessions, sessionId, 'session')
  return d.queue.run(taskId, async () => {
    const shown = (await localTask(d, byId(d.store.get().tasks, taskId, 'task'))) !== null
    await give(d, sessionId, way, built, shown)
  })
}

export function giveLocalMergeToOrchestrator(
  d: LocalMergeDeps,
  sessionId: string,
  way: HandOverWay
): Promise<void> {
  const { taskId } = byId(d.store.get().sessions, sessionId, 'session')
  return d.queue.run(taskId, async () => {
    await offeredTask(d, taskId)
    await give(d, sessionId, way, true, true)
  })
}

// A task the bar handles keeps what went: the whole branch as given, so the bar shows its place in
// the queue; one session's work as Not now at the commit it was taken from, so the bar asks again
// once the branch moves on, as the task keeps its branch and folder.
async function give(
  d: LocalMergeDeps,
  sessionId: string,
  way: HandOverWay,
  built: boolean,
  onBar: boolean
): Promise<void> {
  const taken = await d.handOver(sessionId, way, built)
  if (!onBar) return
  record(d, byId(d.store.get().sessions, sessionId, 'session').taskId, (local) => {
    if (taken === null) local.given = true
    else local.notNowAt = taken
  })
}

export function localMergeAtTurnStart(d: Pick<LocalMergeDeps, 'store'>, sessionId: string): void {
  if (!localMergeToHide(d.store.get(), sessionId)) return
  d.store.update((draft) => hideLocalMergeOnTurnStart(draft, sessionId))
}

// The project's own choice at a clean end of a session's turn, without the question. A session gone
// or a task taken by another operation meanwhile is no work for this turn end.
// Not to be awaited by the turn end, as it waits for the session's step that ends the turn.
export async function localMergeAtTurnEnd(d: LocalMergeDeps, turn: TurnEnd): Promise<void> {
  const session = d.store.get().sessions.find(({ id }) => id === turn.sessionId)
  // A planner or checker merges nothing; a checker is also removed once its turn ends, so a step
  // queued for it would only find it gone.
  if (!endedCleanly(turn) || !session || !mergesOwnWork(session)) return
  try {
    await d.queue.run(session.taskId, () => followProjectChoice(d, session.id))
  } catch (error) {
    d.report(messageOf(error))
  }
}

async function followProjectChoice(d: LocalMergeDeps, sessionId: string): Promise<void> {
  // The session's status is saved by the step that runs the turn end handlers; that step refuses
  // to follow a session being removed or a locked task.
  const settled = await d.sessions.transition(sessionId, () => true).catch(() => false)
  const session = d.store.get().sessions.find(({ id }) => id === sessionId)
  if (!settled || !session) return
  const offered = await readOffered(d, session)
  if (!offered) return
  const { local, facts } = offered
  const state = d.store.get()
  const { task } = local
  const othersWorking = state.sessions.some(
    (other) => other.taskId === task.id && sessionWorking(other)
  )
  const action = turnEndAction(
    projectLocalMerge(state, task.projectId),
    facts,
    othersWorking,
    task.localMerge
  )
  if (action === 'merge') {
    let lock: TaskLock
    try {
      lock = lockMerge(d, task.id)
    } catch {
      // A turn started meanwhile; its own end tries again.
      return
    }
    await mergeTask(d, local, lock, session.id)
  } else if (action === 'hand-over') {
    // Kept when the hand-over fails too, so the bar asks instead of trying again at every turn end.
    record(d, task.id, (kept) => {
      kept.triedAt = facts.tip
    })
    await give(d, session.id, 'branch', true, true)
  }
}

export async function askSessionToFix(d: LocalMergeDeps, sessionId: string): Promise<void> {
  const { taskId } = byId(d.store.get().sessions, sessionId, 'session')
  const { target } = await offeredTask(d, taskId)
  await d.sessions.sendPrompt(sessionId, tEnglish('localMerge.agent.fixClash', { target }))
}

// choosePath answers null when the author cancels.
export async function saveLocalMergePatch(
  d: LocalMergeDeps,
  taskId: string,
  choosePath: (name: string) => Promise<string | null>
): Promise<void> {
  const local = await offeredTask(d, taskId)
  const { task, target } = local
  const patch = await branchPatch(local)
  if (patch.length === 0)
    throw new Error(t('localMerge.patch.empty', { branch: task.branch, target }))
  const path = await choosePath(`${task.branch.replaceAll('/', '-')}.patch`)
  if (path === null) return
  try {
    await writeFile(path, patch)
  } catch (error) {
    throw new Error(t('localMerge.patch.saveFailed', { path, reason: messageOf(error) }), {
      cause: error
    })
  }
}

export async function openProjectFolder(
  d: { store: Pick<StateStore, 'get'>; openPath: (path: string) => Promise<string> },
  projectId: string
): Promise<void> {
  const { name, repoPath } = byId(d.store.get().projects, projectId, 'project')
  // Electron's openPath answers with an error text, empty when the folder opened.
  if (await d.openPath(repoPath)) throw new Error(t('localMerge.openFailed', { project: name }))
}

async function offeredTask(d: LocalMergeDeps, taskId: string): Promise<LocalTask> {
  const local = await localTask(d, byId(d.store.get().tasks, taskId, 'task'))
  if (!local) throw new Error(t('localMerge.notOffered'))
  return local
}

// Null for a task whose work the bar does not handle, and in a project with a remote.
async function localTask(d: LocalMergeDeps, task: Task): Promise<LocalTask | null> {
  if (!localMergeTask(task)) return null
  const { repoPath } = byId(d.store.get().projects, task.projectId, 'project')
  const env = await d.gitEnv(task.projectId)
  if (await hasRemote(repoPath, env)) return null
  return { task, repoPath, target: defaultBranchOf(task.baseRef), env }
}

// The branch's work since it left the default branch as one patch git apply takes in any copy of the
// project: fixed path prefixes and no external or text-converting diff, whatever the git config says.
function branchPatch({ task, repoPath, target, env }: LocalTask): Promise<Buffer> {
  return gitBytes(
    repoPath,
    [
      'diff',
      '--binary',
      '--full-index',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      `refs/heads/${target}...refs/heads/${task.branch}`,
      '--'
    ],
    env
  )
}

// Whether the folder's files already hold the branch's work, committed or not: its patch taken out
// again would apply. A branch that changes nothing in the end has nothing to bring in.
async function workInFolder(local: LocalTask): Promise<boolean> {
  const patch = await branchPatch(local)
  if (patch.length === 0) return true
  const args = ['apply', '--reverse', '--check', '--whitespace=nowarn', '-']
  try {
    await gitBytes(local.repoPath, args, local.env, patch)
    return true
  } catch (error) {
    if (exitedWith(error, 1)) return false
    throw error
  }
}

function record(
  d: LocalMergeDeps,
  taskId: string,
  change: (local: LocalMergeRecord) => void
): void {
  d.store.update((draft) => {
    change((byId(draft.tasks, taskId, 'task').localMerge ??= {}))
  })
}

function refuseClash(d: LocalMergeDeps, taskId: string, files: string[], tip: string): void {
  record(d, taskId, (local) => {
    local.refused = { kind: 'clash', files, tip }
  })
}

// The same status that found the folder unsaved, so the two agree; files outside git are not counted.
async function unsavedFiles(repoPath: string, env: NodeJS.ProcessEnv): Promise<string[]> {
  return porcelainPaths(
    await git(repoPath, ['status', '--porcelain', '-z', '--untracked-files=no'], env)
  )
}

// Read in memory, so the folder is never left partway through a merge.
async function clashingFiles(
  repoPath: string,
  branch: string,
  target: string,
  env: NodeJS.ProcessEnv
): Promise<string[]> {
  const args = ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z']
  try {
    await git(repoPath, [...args, `refs/heads/${target}`, `refs/heads/${branch}`], env)
    return []
  } catch (error) {
    // Exit 1 is a conflict: the tree, then the clashing files.
    if (!exitedWith(error, 1)) throw error
    return [...new Set(gitOutputOf(error).split('\0').slice(1).filter(Boolean))]
  }
}
