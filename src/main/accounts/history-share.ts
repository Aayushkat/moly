import { lstat, mkdir, readdir, readlink, rename, rmdir, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { AiAccount, AppState, Vendor } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { unlessCode } from '../errno'
import { paths } from '../paths'
import { isSamePath, within } from '../path-check'
import { CannotLink, checkLinkable, linkedTarget, linkShared } from '../shared-link'
import { KeyedQueue } from '../keyed-queue'
import { isIsolatedSpace, spacesHoldingAccount } from './space-accounts'

// Different accounts can start together but merge into the same destination.
const historyGuard = new KeyedQueue()
export const MERGE_PENDING_SUFFIX = '.moly-merge-pending'

export function withSharedHistory<T>(sharedDir: string, fn: () => Promise<T>): Promise<T> {
  return historyGuard.run(resolve(sharedDir), fn)
}

export const CODEX_HISTORY_DIRS = ['sessions', 'archived_sessions'] as const

export const CLAUDE_HISTORY_DIRS = [
  'projects',
  'session-env',
  'file-history',
  'shell-snapshots',
  'todos',
  'paste-cache',
  'tasks',
  'plans',
  'transcripts'
] as const

export function historyDirsFor(vendor: Vendor): readonly string[] {
  return vendor === 'codex' ? CODEX_HISTORY_DIRS : CLAUDE_HISTORY_DIRS
}

export async function prepareSharedHistory(
  state: AppState,
  account: AiAccount,
  inUse: boolean
): Promise<void> {
  const base = historyBaseFor(state, account)
  const dirs = historyDirsFor(account.vendor)
  if (inUse) {
    if (!(await repairSharedHistory(account.configDir, base, dirs)))
      throw new Error(t('history.unshared', { label: account.label }))
  } else await shareHistory(account.configDir, base, dirs)
}

// An isolated space keeps the history of its dedicated accounts apart; an account other
// spaces also hold is not dedicated and stays on claudeBase().
export function historyBaseFor(state: AppState, account: AiAccount): string {
  const holders = spacesHoldingAccount(state, account.id)
  return holders.length === 1 && isIsolatedSpace(holders[0])
    ? paths.spaceHistoryBase(holders[0].id)
    : account.vendor === 'codex'
      ? paths.codexBase()
      : paths.claudeBase()
}

export async function historyLinkedElsewhere(
  configDir: string,
  base: string,
  dirs: readonly string[] = historyDirsFor('claude')
): Promise<boolean> {
  for (const dir of dirs) {
    const target = await linkedTarget(join(configDir, dir))
    if (target !== null && !within(target, resolve(base))) return true
  }
  return false
}

async function linksTo(path: string, target: string): Promise<boolean> {
  const linked = await linkedTarget(path)
  return linked !== null && isSamePath(linked, resolve(target))
}

// Shared folders can be recreated while an account is in use; links are never changed here.
export async function repairSharedHistory(
  configDir: string,
  sharedDir: string,
  dirs: readonly string[] = historyDirsFor('claude')
): Promise<boolean> {
  return (
    await Promise.all(
      dirs.map(async (dir) => {
        const target = join(sharedDir, dir)
        if (!(await linksTo(join(configDir, dir), target))) return false
        await mkdir(target, { recursive: true })
        return true
      })
    )
  ).every(Boolean)
}

export function shareHistory(
  configDir: string,
  sharedDir: string,
  dirs: readonly string[] = historyDirsFor('claude')
): Promise<{ conflicts: string[] }> {
  return withSharedHistory(sharedDir, () =>
    mergeHistory(resolve(configDir), resolve(sharedDir), dirs)
  )
}

async function mergeHistory(
  configDir: string,
  sharedDir: string,
  dirs: readonly string[]
): Promise<{ conflicts: string[] }> {
  const conflicts: string[] = []
  await mkdir(sharedDir, { recursive: true })
  await checkLinkable(sharedDir, configDir).catch((error: unknown) => {
    if (!(error instanceof CannotLink)) throw error
    throw new Error(t('history.notShareable', { path: error.path }), { cause: error })
  })
  // The merge moves files by rename, which needs one volume even where a junction would not.
  if ((await stat(configDir)).dev !== (await stat(sharedDir)).dev)
    throw new Error(t('history.differentDisks'))
  const toLink = []
  for (const dir of dirs) {
    const source = join(configDir, dir)
    const target = join(sharedDir, dir)
    await mkdir(target, { recursive: true })
    const entry = await unlessCode('ENOENT', null, lstat(source))
    if (entry?.isSymbolicLink()) {
      if (await linksTo(source, target)) continue
      throw new Error(
        t('history.wrongLink', { dir: source, target: await readlink(source), sharedDir: target })
      )
    }
    toLink.push({ source, target, entry })
  }
  for (const { source, target, entry } of toLink) {
    if (entry) await merge(source, target, `${source}${MERGE_PENDING_SUFFIX}`, conflicts)
    await linkShared(target, source, 'folder')
  }
  return { conflicts }
}

async function merge(
  source: string,
  target: string,
  pending: string,
  conflicts: string[]
): Promise<void> {
  for (const name of await readdir(source)) {
    const from = join(source, name)
    const to = join(target, name)
    const existing = await unlessCode('ENOENT', null, lstat(to))
    if (!existing) await rename(from, to)
    else if (existing.isDirectory() && (await lstat(from)).isDirectory()) {
      await merge(from, to, join(pending, name), conflicts)
    } else {
      await mkdir(pending, { recursive: true })
      let saved = join(pending, name)
      let suffix = 1
      while (await unlessCode('ENOENT', null, lstat(saved)))
        saved = join(pending, `${name}.${suffix++}`)
      await rename(from, saved)
      conflicts.push(saved)
    }
  }
  await rmdir(source)
}
