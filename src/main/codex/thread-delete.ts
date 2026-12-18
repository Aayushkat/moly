import { lstat, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { UsageFailureKind } from '../../shared/types'
import { SESSION_ID } from '../../shared/sessions'
import { t } from '../../renderer/src/strings/t'
import type { AgentLogTarget } from '../agents/agent-log'
import type { CliCommand } from '../agents/cli-command'
import { ProcessGroupTerminationError } from '../agents/process-group'
import { atPath, deleteFailed, unlinkGone, unlessCode } from '../errno'
import { UsageReadError } from '../limits/usage'
import { isRecord } from '../../shared/record'
import { AppServerReplyError, openCodexAppServer, type AppServerRpc } from './app-server-rpc'

export interface CodexThreadRef {
  id: string
  sessionId: string
  parentThreadId: string | null
}
export function deletionOrder(threads: CodexThreadRef[], rootId: string): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  const visit = (id: string): void => {
    if (seen.has(id)) return
    seen.add(id)
    for (const child of threads)
      if (child.id !== rootId && child.parentThreadId === id) visit(child.id)
    result.push(id)
  }
  for (const thread of threads) if (thread.id !== rootId) visit(thread.id)
  visit(rootId)
  return result
}
export function codexThreadGone(message: string): boolean {
  return /no rollout found for thread id|thread not found:|invalid thread id:|not persisted/i.test(
    message
  )
}
export function codexThreadBusy(message: string): boolean {
  return /\bthread \S+ already has an active writer\b/.test(message)
}
const SOURCE_KINDS = [
  'cli',
  'vscode',
  'exec',
  'appServer',
  'subAgent',
  'subAgentReview',
  'subAgentCompact',
  'subAgentThreadSpawn',
  'subAgentOther',
  'unknown'
]
const gone = (error: unknown): boolean =>
  error instanceof AppServerReplyError && codexThreadGone(error.serverMessage)
const unloaded = (error: unknown): boolean =>
  error instanceof AppServerReplyError && codexThreadNotLoaded(error.serverMessage)
export async function readThread(rpc: AppServerRpc, id: string): Promise<unknown | null> {
  try {
    return await rpc.request('thread/read', { threadId: id, includeTurns: false })
  } catch (error) {
    if (gone(error) || unloaded(error)) return null
    throw error
  }
}
async function listTree(
  rpc: AppServerRpc,
  sessionId: string,
  rootId: string
): Promise<CodexThreadRef[]> {
  const listed = new Map<string, CodexThreadRef>()
  for (const archived of [false, true]) {
    let cursor: string | null = null
    const cursors = new Set<string>()
    do {
      const response: unknown = await rpc.request('thread/list', {
        archived,
        cursor,
        sourceKinds: SOURCE_KINDS,
        modelProviders: [],
        limit: 100
      })
      if (!isRecord(response) || !Array.isArray(response.data))
        throw new Error(t('errors.remove.codex.badList'))
      for (const thread of response.data) {
        if (!isRecord(thread) || typeof thread.id !== 'string') continue
        listed.set(thread.id, {
          id: thread.id,
          sessionId: typeof thread.sessionId === 'string' ? thread.sessionId : '',
          parentThreadId: typeof thread.parentThreadId === 'string' ? thread.parentThreadId : null
        })
      }
      cursor = typeof response.nextCursor === 'string' ? response.nextCursor : null
      if (cursor && cursors.has(cursor)) throw new Error(t('errors.remove.codex.badList'))
      if (cursor) cursors.add(cursor)
    } while (cursor)
  }
  const tree = new Map<string, CodexThreadRef>()
  for (let grew = true; grew;) {
    grew = false
    for (const thread of listed.values())
      if (
        !tree.has(thread.id) &&
        (thread.sessionId === sessionId ||
          thread.id === rootId ||
          thread.parentThreadId === rootId ||
          tree.has(thread.parentThreadId ?? ''))
      ) {
        tree.set(thread.id, thread)
        grew = true
      }
  }
  return [...tree.values()]
}
async function snapshotPaths(home: string, ids: string[]): Promise<string[]> {
  const folder = join(home, 'shell_snapshots')
  const entry = await atPath(folder, unlessCode('ENOENT', null, lstat(folder)), deleteFailed)
  if (!entry) return []
  if (!entry.isDirectory() || entry.isSymbolicLink())
    throw new Error(t('errors.remove.foreignLink', { path: folder }))
  const allowed = new Set(ids.filter((id) => SESSION_ID.test(id)))
  const files = await atPath(folder, unlessCode('ENOENT', [], readdir(folder)), deleteFailed)
  return files
    .filter((name) => {
      const match = /^(.+)\.\d+\.sh$/.exec(name)
      return match?.[1] !== undefined && allowed.has(match[1])
    })
    .map((name) => join(folder, name))
}
export function codexThreadNotLoaded(message: string): boolean {
  return /^thread not loaded:/i.test(message)
}
export async function deleteCodexThread(
  target: Extract<AgentLogTarget, { agent: 'codex' }>,
  deps: {
    open?: typeof openCodexAppServer
    codex: CliCommand | null
    pathValue: string
    appVersion: string
    cwd: string
    signal?: AbortSignal
    deleted?: () => void
  }
): Promise<void> {
  const { codex } = deps
  if (!codex) throw new Error(t('errors.remove.codex.missing'))
  if (
    !(await atPath(
      target.codexHome,
      unlessCode('ENOENT', null, lstat(target.codexHome)),
      deleteFailed
    ))
  )
    return
  try {
    deps.signal?.throwIfAborted()
    const rpc = await (deps.open ?? openCodexAppServer)({
      ...deps,
      codex,
      codexHome: target.codexHome
    })
    try {
      const root = await readThread(rpc, target.id)
      const sessionId =
        isRecord(root) && isRecord(root.thread) && typeof root.thread.sessionId === 'string'
          ? root.thread.sessionId
          : target.id
      const threads = await listTree(rpc, sessionId, target.id)
      const order = deletionOrder(threads, target.id)
      const files = await snapshotPaths(target.codexHome, order)
      for (const id of order) {
        deps.signal?.throwIfAborted()
        for (const path of files.filter((path) => basename(path).startsWith(`${id}.`))) {
          deps.signal?.throwIfAborted()
          await unlinkGone(path, deps.deleted)
        }
        try {
          await rpc.request('thread/delete', { threadId: id })
          deps.deleted?.()
        } catch (error) {
          if (gone(error)) continue
          if (error instanceof AppServerReplyError && codexThreadBusy(error.serverMessage))
            throw new Error(t('errors.remove.codex.busy'), { cause: error })
          deps.deleted?.()
          throw error
        }
      }
      deps.signal?.throwIfAborted()
      if ((await readThread(rpc, target.id)) || (await listTree(rpc, sessionId, target.id)).length)
        throw new Error(t('errors.remove.codex.stillThere'))
      deps.signal?.throwIfAborted()
      const [rewritten] = await snapshotPaths(target.codexHome, order)
      if (rewritten) throw new Error(t('errors.remove.rewritten', { path: rewritten }))
    } finally {
      await rpc.close()
    }
  } catch (error) {
    if (error instanceof ProcessGroupTerminationError) throw error
    deps.signal?.throwIfAborted()
    if (error instanceof UsageReadError) {
      const keys: Partial<Record<UsageFailureKind, 'missing' | 'closed' | 'timeout'>> = {
        codexMissing: 'missing',
        probeClosed: 'closed',
        probeTimeout: 'timeout'
      }
      const key = keys[error.kind] ?? 'failed'
      throw new Error(t(`errors.remove.codex.${key}`, { message: error.message.slice(0, 300) }), {
        cause: error
      })
    }
    if (error instanceof AppServerReplyError)
      throw new Error(
        t('errors.remove.codex.failed', { message: error.serverMessage.slice(0, 300) }),
        { cause: error }
      )
    throw error
  }
}
