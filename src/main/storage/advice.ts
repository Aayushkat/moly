import { isAbsolute, join, relative, sep } from 'node:path'
import { DAY_MS, SESSION_ID } from '../../shared/sessions'
import {
  FREE_KINDS,
  type AdviceAges,
  type FreeItem,
  type FreeKind,
  type FreeTarget
} from '../../shared/storage'
import type { AppState, Task } from '../../shared/types'
import { effectiveMergePolicy } from '../finish/merge-policy'
import { folderBytes, type StorageFs } from './measure'

const ROLLOUT =
  /^rollout-.+-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i
const CLAUDE_LOGS = ['projects']
const CODEX_LOGS = ['sessions', 'archived_sessions']
const HISTORY_LOGS = [...CLAUDE_LOGS, ...CODEX_LOGS]

export interface BranchFacts {
  // Null when the branch is gone.
  tip: string | null
  pr: { state: 'OPEN' | 'MERGED' | 'CLOSED'; head: string } | null
  uncommitted: number
}

export interface AdviceFolders {
  worktrees: string
  accounts: string
  spaces: string
  checkpoints: string
}

export interface AdviceInput {
  state: AppState
  // Sessions whose agent is running, busy or not.
  live: ReadonlySet<string>
  now: number
  ages: AdviceAges
  folders: AdviceFolders
}

export interface AdviceSources {
  fs: StorageFs
  // Asked only for a worktree that passes every other check.
  branch: (task: Task) => Promise<BranchFacts | null>
}

// Moly makes a task's worktree at <root>/<space slug>/<project slug>/<name>.
function inMolyWorktrees(root: string, task: Task): boolean {
  const from = relative(root, task.worktreePath)
  const parts = from.split(sep)
  return (
    !task.adopted &&
    !isAbsolute(from) &&
    parts.length === 3 &&
    parts.every((part) => part !== '' && part !== '..' && part !== '.')
  )
}

function inUse(input: Pick<AdviceInput, 'state' | 'live'>, taskId: string): boolean {
  const sessions = input.state.sessions.filter((session) => session.taskId === taskId)
  const ids = new Set(sessions.map(({ id }) => id))
  return (
    sessions.some(
      (session) =>
        input.live.has(session.id) ||
        session.removing ||
        session.status === 'running' ||
        session.status === 'queued'
    ) || input.state.pendingPrompts.some((prompt) => ids.has(prompt.sessionId))
  )
}

function lastUsed(state: AppState, task: Task): number {
  return Math.max(
    Date.parse(task.createdAt),
    ...state.sessions
      .filter((session) => session.taskId === task.id)
      .map((session) => Date.parse(session.lastActiveAt))
  )
}

export const olderThan = (now: number, since: number, days: number): boolean =>
  now - since >= days * DAY_MS

// A Moly-made worktree no session uses and nobody opened for `days`.
export function restingTask(
  input: Pick<AdviceInput, 'state' | 'live' | 'now' | 'folders'>,
  taskId: string,
  days: number
): Task | null {
  const task = input.state.tasks.find(({ id }) => id === taskId)
  if (!task || !inMolyWorktrees(input.folders.worktrees, task) || inUse(input, task.id)) return null
  return olderThan(input.now, lastUsed(input.state, task), days) ? task : null
}

// The removal path checks merges through the pull request, so only its policies qualify.
export function removableByMerge(state: AppState, task: Task): boolean {
  const policy = effectiveMergePolicy(state, task.id)
  return policy === 'pr' || policy === 'pr-auto'
}

// A squash merge leaves the branch's commits out of the base branch; the merged pull request still
// holds them, so a tip equal to its head means nothing is missing from the remote.
export function mergedAndSaved(facts: BranchFacts | null): boolean {
  return (
    facts?.pr?.state === 'MERGED' &&
    facts.tip !== null &&
    facts.tip === facts.pr.head &&
    facts.uncommitted === 0
  )
}

function partsBelow(root: string, path: string): string[] | null {
  const from = relative(root, path)
  const parts = from.split(sep)
  return from === '' || isAbsolute(from) || parts[0] === '..' ? null : parts
}

// Agents write chat logs only into Moly's own folders at <accounts>/<vendor>/<account>/<log folder>
// and, for an isolated space, <spaces>/<space>/history/<log folder>. Gives the log folders allowed
// there and the path inside the account or history folder.
function logPlace(
  folders: Pick<AdviceFolders, 'accounts' | 'spaces'>,
  path: string
): { logs: readonly string[]; inside: string[] } | null {
  const inAccounts = partsBelow(folders.accounts, path)
  if (inAccounts) {
    const [vendor] = inAccounts
    const logs = vendor === 'claude' ? CLAUDE_LOGS : vendor === 'codex' ? CODEX_LOGS : []
    return { logs, inside: inAccounts.slice(2) }
  }
  const inSpaces = partsBelow(folders.spaces, path)
  return inSpaces?.[1] === 'history' ? { logs: HISTORY_LOGS, inside: inSpaces.slice(2) } : null
}

// The agent session id of a chat log an agent wrote in one of Moly's folders; null for any other file.
export function chatLogId(
  folders: Pick<AdviceFolders, 'accounts' | 'spaces'>,
  path: string
): string | null {
  const place = logPlace(folders, path)
  if (!place) return null
  const [folder, ...rest] = place.inside
  const name = rest.at(-1) ?? ''
  if (!place.logs.includes(folder) || rest.length === 0) return null
  if (folder === 'projects')
    return rest.length === 2 && name.endsWith('.jsonl') && SESSION_ID.test(name.slice(0, -6))
      ? name.slice(0, -6).toLowerCase()
      : null
  return ROLLOUT.exec(name)?.[1].toLowerCase() ?? null
}

export function shownSessionIds(state: AppState): Set<string> {
  return new Set(
    state.sessions.flatMap(({ acpSessionId }) => (acpSessionId ? [acpSessionId.toLowerCase()] : []))
  )
}

// Rewind points live in a folder named by their task; with no chat left there, nothing returns to them.
export function deadCheckpoints(state: AppState, name: string): boolean {
  return !state.sessions.some((session) => session.taskId === name)
}

async function dirsIn(fs: StorageFs, dir: string): Promise<string[]> {
  return ((await fs.entries(dir)) ?? [])
    .filter(({ kind }) => kind === 'dir')
    .map(({ name }) => name)
}

async function worktreeAdvice(
  sources: AdviceSources,
  input: AdviceInput
): Promise<{ worktrees: FreeTarget[]; packages: FreeTarget[] }> {
  const worktrees: FreeTarget[] = []
  const packages: FreeTarget[] = []
  for (const task of input.state.tasks) {
    const { id, worktreePath } = task
    const resting = (days: number): boolean => restingTask(input, id, days) !== null
    if (!resting(Math.min(input.ages.worktrees, input.ages.packages))) continue
    const entries = await sources.fs.entries(worktreePath)
    if (!entries) continue
    if (
      resting(input.ages.worktrees) &&
      removableByMerge(input.state, task) &&
      mergedAndSaved(await sources.branch(task))
    ) {
      worktrees.push({ id, bytes: await folderBytes(sources.fs, worktreePath) })
      continue
    }
    const modules = entries.some(({ name, kind }) => name === 'node_modules' && kind === 'dir')
    if (!modules || !resting(input.ages.packages)) continue
    const bytes = await folderBytes(sources.fs, join(worktreePath, 'node_modules'))
    if (bytes > 0) packages.push({ id, bytes })
  }
  return { worktrees, packages }
}

// Only real folders are listed below Moly's folders: each account links its log folders to a shared
// history, often the agent's own home folder, and a link is never followed.
async function chatAdvice(sources: AdviceSources, input: AdviceInput): Promise<FreeTarget[]> {
  const { accounts, spaces } = input.folders
  const shown = shownSessionIds(input.state)
  const found: FreeTarget[] = []
  const walk = async (dir: string): Promise<void> => {
    for (const entry of (await sources.fs.entries(dir)) ?? []) {
      const path = join(dir, entry.name)
      if (entry.kind === 'dir') await walk(path)
      else if (entry.kind === 'file') {
        const id = chatLogId(input.folders, path)
        if (id && !shown.has(id) && olderThan(input.now, entry.modifiedMs, input.ages.chats))
          found.push({ id: path, bytes: entry.bytes })
      }
    }
  }
  const homes: string[] = []
  for (const vendor of await dirsIn(sources.fs, accounts))
    for (const account of await dirsIn(sources.fs, join(accounts, vendor)))
      homes.push(join(accounts, vendor, account))
  for (const space of await dirsIn(sources.fs, spaces))
    if ((await dirsIn(sources.fs, join(spaces, space))).includes('history'))
      homes.push(join(spaces, space, 'history'))
  for (const home of homes)
    for (const folder of await dirsIn(sources.fs, home))
      if (HISTORY_LOGS.includes(folder)) await walk(join(home, folder))
  return found
}

async function checkpointAdvice(sources: AdviceSources, input: AdviceInput): Promise<FreeTarget[]> {
  const found: FreeTarget[] = []
  for (const name of await dirsIn(sources.fs, input.folders.checkpoints)) {
    if (!deadCheckpoints(input.state, name)) continue
    const path = join(input.folders.checkpoints, name)
    found.push({ id: path, bytes: await folderBytes(sources.fs, path) })
  }
  return found
}

export async function buildAdvice(sources: AdviceSources, input: AdviceInput): Promise<FreeItem[]> {
  const { worktrees, packages } = await worktreeAdvice(sources, input)
  const targets: Record<FreeKind, FreeTarget[]> = {
    worktrees,
    packages,
    chats: await chatAdvice(sources, input),
    checkpoints: await checkpointAdvice(sources, input)
  }
  return FREE_KINDS.filter((kind) => targets[kind].length > 0).map((kind) => ({
    kind,
    bytes: targets[kind].reduce((sum, { bytes }) => sum + bytes, 0),
    targets: targets[kind]
  }))
}
