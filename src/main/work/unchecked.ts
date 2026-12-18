import { isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { SessionWork, WorkItem } from '../../shared/types'
import { hasGitName, relativeInside } from '../path-check'
import { isOpen } from './work-items'

export const MAX_UNCHECKED = 200

const LOCKFILES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
  'Cargo.lock',
  'Gemfile.lock',
  'poetry.lock',
  'uv.lock',
  'Pipfile.lock',
  'composer.lock',
  'go.sum',
  'flake.lock',
  'Podfile.lock',
  'pubspec.lock',
  'mix.lock'
])

export function workActive(work: SessionWork | undefined): boolean {
  return work?.items.some(isOpen) ?? false
}

// Commits are seen at turn end, so they belong to work items when one was open when the turn started
// or ended, or one was started or reported on during it. Without a snapshot from the turn's start,
// only the end counts.
export function activeDuring(before: WorkItem[] | undefined, after: WorkItem[]): boolean {
  const open = (items: WorkItem[]): boolean => items.some(isOpen)
  if (open(after)) return true
  if (!before) return false
  const progress = (item: WorkItem): WorkItem => ({ ...item, nudges: 0 })
  return (
    open(before) ||
    after.some((item) => {
      const earlier = before.find(({ id }) => id === item.id)
      return !earlier || !isDeepStrictEqual(progress(earlier), progress(item))
    })
  )
}

// A worktree-relative path, or null for a file outside the worktree, under .git or a lockfile.
export function trackedPath(worktree: string, path: string): string | null {
  const inside = relativeInside(isAbsolute(path) ? path : join(worktree, path), worktree)
  if (!inside || hasGitName(inside) || LOCKFILES.has(inside.split('/').at(-1) ?? '')) return null
  return inside
}

// Changes made while a work item was being built or checked belong to it, not to the unchecked list.
export function noteUnchecked(work: SessionWork, files: string[], active: boolean): SessionWork {
  if (active) return work
  const next = [...new Set([...work.unchecked, ...files])]
  return next.length === work.unchecked.length
    ? work
    : { ...work, unchecked: next.slice(-MAX_UNCHECKED) }
}

interface ToolCallUpdate {
  sessionUpdate: 'tool_call' | 'tool_call_update'
  toolCallId: string
  kind?: string | null
  status?: string | null
  locations?: { path: string }[] | null
}

// The agent's file-edit tool calls, by id: kind and locations can arrive in any update of a call,
// and its paths count once it completes.
export class EditCalls {
  private readonly calls = new Map<string, { edit: boolean; paths: string[] }>()

  observe(update: ToolCallUpdate): string[] {
    const call = this.calls.get(update.toolCallId) ?? { edit: false, paths: [] }
    if (update.kind) call.edit = update.kind === 'edit'
    if (update.locations?.length) call.paths = update.locations.map(({ path }) => path)
    if (update.status === 'completed' || update.status === 'failed') {
      this.calls.delete(update.toolCallId)
      return update.status === 'completed' && call.edit ? call.paths : []
    }
    this.calls.set(update.toolCallId, call)
    return []
  }
}
