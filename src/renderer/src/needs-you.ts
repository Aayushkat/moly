import type { SpaceTagData } from './board-model'
import { isPullKey, type PullRow } from './pull-requests'

export type NeedsYouKind = 'permission' | 'question' | 'stopped' | 'finished'

export interface NeedsYou {
  kind: NeedsYouKind
  space: SpaceTagData
  sessionId: string
  requestId: string | null
  title: string
  // When the session started waiting: the request's time, or the session's last status change.
  since: string
}

const KIND_ORDER: Record<NeedsYouKind, number> = {
  permission: 0,
  question: 1,
  stopped: 2,
  finished: 3
}

// Permissions, then questions, then errors, then finished work; oldest first within each.
export function orderNeedsYou(rows: readonly NeedsYou[]): NeedsYou[] {
  return [...rows].sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.since.localeCompare(b.since)
  )
}

export function rowKey(row: Pick<NeedsYou, 'kind' | 'sessionId' | 'requestId' | 'since'>): string {
  return `${row.sessionId}/${row.kind}/${row.requestId ?? row.since}`
}

// A permission card stays while its request is open; any other card until its session's status
// changes, which moves the session's lastActiveAt.
export function cardOpen(
  key: string,
  sessions: readonly { id: string; lastActiveAt: string }[],
  requestIds: ReadonlySet<string>
): boolean {
  const [sessionId, kind, ...ref] = key.split('/')
  const session = sessions.find(({ id }) => id === sessionId)
  if (!session) return false
  return kind === 'permission'
    ? requestIds.has(ref.join('/'))
    : session.lastActiveAt === ref.join('/')
}

// A result is one stop of a session; its next status change makes a new one, which shows again.
export function resultKey(session: { id: string; lastActiveAt: string }): string {
  return `${session.id}@${session.lastActiveAt}`
}

function resultKeyOf(row: NeedsYou): string {
  return resultKey({ id: row.sessionId, lastActiveAt: row.since })
}

function isResult(row: NeedsYou): boolean {
  return row.kind === 'stopped' || row.kind === 'finished'
}

// Hidden results of sessions that have moved on or are gone are dropped on the way.
export function hideResult(
  hidden: readonly string[],
  row: NeedsYou,
  sessions: readonly { id: string; lastActiveAt: string }[]
): string[] {
  const live = new Set(sessions.map(resultKey))
  const key = resultKeyOf(row)
  return [...hidden.filter((item) => item !== key && (live.has(item) || isPullKey(item))), key]
}

export function visibleNeedsYou<T extends { needsYou: NeedsYou[] }>(
  model: T,
  hidden: readonly string[]
): T {
  if (hidden.length === 0) return model
  const keys = new Set(hidden)
  return {
    ...model,
    needsYou: model.needsYou.filter((row) => !isResult(row) || !keys.has(resultKeyOf(row)))
  }
}

export type ResultItem = { kind: 'session'; row: NeedsYou } | { kind: 'pull'; row: PullRow }

// Errors, then pull requests oldest first, then finished work; results come in their own order.
export function resultsInOrder(
  results: readonly NeedsYou[],
  pulls: readonly PullRow[]
): ResultItem[] {
  const session = (row: NeedsYou): ResultItem => ({ kind: 'session', row })
  return [
    ...results.filter(({ kind }) => kind !== 'finished').map(session),
    ...[...pulls]
      .sort((a, b) => a.since.localeCompare(b.since))
      .map((row): ResultItem => ({ kind: 'pull', row })),
    ...results.filter(({ kind }) => kind === 'finished').map(session)
  ]
}

// Rows that were not there before.
export function arrivals(seen: ReadonlySet<string>, keys: readonly string[]): Set<string> {
  return new Set(keys.filter((key) => !seen.has(key)))
}
