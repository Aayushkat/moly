import { lstat, readdir, readlink, realpath, rm, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { AppState } from '../../shared/types'
import { SESSION_ID } from '../../shared/sessions'
import { t } from '../../renderer/src/strings/t'
import { atPath, deleteFailed, unlessCode, hasCode } from '../errno'
import { paths } from '../paths'
import { MERGE_PENDING_SUFFIX, withSharedHistory } from '../accounts/history-share'
import type { ClaudeHome } from './agent-log'

const HISTORY_ROOTS = ['projects', 'file-history', 'session-env', 'todos', 'tasks'] as const
const LOCAL_ROOTS = ['debug', 'telemetry'] as const

export async function listClaudeAccountDirs(
  state: AppState,
  root = paths.accountsRoot()
): Promise<string[]> {
  const folder = join(root, 'claude')
  const entries = await atPath(
    folder,
    unlessCode('ENOENT', [], readdir(folder, { withFileTypes: true })),
    deleteFailed
  )
  return [
    ...new Set([
      ...state.aiAccounts
        .filter((account) => account.vendor === 'claude')
        .map((account) => account.configDir),
      ...entries.filter((entry) => entry.isDirectory()).map((entry) => join(folder, entry.name))
    ])
  ]
}

interface Root {
  dir: string
  kind: string
  pending: boolean
}
async function rootsFor(homes: ClaudeHome[]): Promise<Root[]> {
  const roots = new Map<string, Root>()
  const add = async (home: ClaudeHome, kind: string, pending: boolean): Promise<void> => {
    const file = join(home.dir, `${kind}${pending ? MERGE_PENDING_SUFFIX : ''}`)
    const entry = await atPath(file, unlessCode('ENOENT', null, lstat(file)), deleteFailed)
    if (!entry) return
    if (home.account && entry.isSymbolicLink()) {
      const target = resolve(dirname(file), await atPath(file, readlink(file), deleteFailed))
      if (
        pending ||
        !HISTORY_ROOTS.some((root) => root === kind) ||
        target !== resolve(home.historyBase, kind)
      )
        throw new Error(t('errors.remove.foreignLink', { path: file }))
    }
    if (pending && !entry.isDirectory()) return
    if (!entry.isDirectory() && !entry.isSymbolicLink()) return
    const canonical = await atPath(file, unlessCode('ENOENT', null, realpath(file)), deleteFailed)
    if (canonical && !roots.has(canonical)) roots.set(canonical, { dir: canonical, kind, pending })
  }
  for (const home of homes) {
    for (const kind of [...HISTORY_ROOTS, ...LOCAL_ROOTS]) await add(home, kind, false)
    if (home.account) for (const kind of HISTORY_ROOTS) await add(home, kind, true)
  }
  return [...roots.values()]
}

export async function claudeLogPaths(homes: ClaudeHome[], id: string): Promise<string[]> {
  if (!SESSION_ID.test(id)) return []
  const roots = await rootsFor(homes)
  const found: string[] = []
  const add = async (file: string): Promise<void> => {
    if (await atPath(file, unlessCode('ENOENT', null, lstat(file)), deleteFailed)) found.push(file)
  }
  const exact = (name: string, expected: string, pending: boolean): boolean =>
    name === expected ||
    (pending && name.startsWith(`${expected}.`) && /^\d+$/.test(name.slice(expected.length + 1)))
  for (const { dir, kind, pending } of roots) {
    const entries = await atPath(dir, readdir(dir, { withFileTypes: true }), deleteFailed)
    if (kind === 'projects') {
      for (const project of entries.filter((entry) => entry.isDirectory())) {
        const folder = join(dir, project.name)
        const names = await atPath(folder, unlessCode('ENOENT', [], readdir(folder)), deleteFailed)
        for (const name of names)
          if (exact(name, `${id}.jsonl`, pending) || exact(name, id, pending))
            await add(join(folder, name))
      }
      continue
    }
    for (const entry of entries) {
      const name = entry.name
      const matches =
        kind === 'todos'
          ? new RegExp(`^${id}-agent-.*\\.json${pending ? '(?:\\.\\d+)?' : ''}$`).test(name)
          : kind === 'telemetry'
            ? name.startsWith(`1p_failed_events.${id}.`) && name.endsWith('.json')
            : exact(name, kind === 'debug' ? `${id}.txt` : id, pending)
      if (matches) await add(join(dir, name))
    }
  }
  return found
}

export async function removeClaudeLog(
  homes: ClaudeHome[],
  id: string,
  o: { signal?: AbortSignal; deleted?: () => void; remove?: (path: string) => Promise<void> }
): Promise<void> {
  const base = homes[0]?.historyBase
  if (!base || !SESSION_ID.test(id)) return
  await withSharedHistory(base, async () => {
    o.signal?.throwIfAborted()
    const files = await claudeLogPaths(homes, id)
    for (const path of files) {
      o.signal?.throwIfAborted()
      const entry = await atPath(path, unlessCode('ENOENT', null, lstat(path)), deleteFailed)
      if (!entry) continue
      try {
        if (o.remove) await o.remove(path)
        else if (entry.isDirectory()) await rm(path, { recursive: true })
        else await unlink(path)
        o.deleted?.()
      } catch (error) {
        if (entry.isDirectory()) o.deleted?.()
        if (hasCode(error, 'ENOENT')) continue
        throw deleteFailed(path, error)
      }
    }
    o.signal?.throwIfAborted()
    const [rewritten] = await claudeLogPaths(homes, id)
    if (rewritten) throw new Error(t('errors.remove.rewritten', { path: rewritten }))
  })
}
