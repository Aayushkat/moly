import { tEnglish } from '../../renderer/src/strings/t'
import {
  worktreePull,
  type CheckState,
  type PullsSnapshot,
  type ReviewDecision
} from '../../shared/pull-requests'
import type { AgentKind, AppState, PendingAttention, Session, Task } from '../../shared/types'
import { isCallerSession, type CallerContext } from './molylab-mcp'

export const OVERVIEW_PAGE = { default: 20, max: 50 }
// The page stops growing past this many characters, keeping at least one worktree.
export const OVERVIEW_MAX_CHARS = 24_000
const SESSIONS_PER_WORKTREE = 12

const FIELD_MAX_CHARS = { title: 120, name: 80, reason: 240 }

export type OverviewLive = Pick<
  PendingAttention,
  'quickReplies' | 'requests' | 'errors' | 'liveActivities'
>

type SessionState = 'working' | 'waiting' | 'failed' | 'done'

interface SessionRow {
  id: string
  name: string
  agent: AgentKind
  state: SessionState
  why?: string
  you?: true
}

type PullView =
  | { state: 'notReadYet' }
  | { state: 'none' }
  | { state: 'unreadable' }
  | {
      state: 'open'
      number: number
      url: string
      draft: boolean
      checks: CheckState
      failedChecks: number
      review: ReviewDecision
      conflict: boolean
      unresolvedComments: number
    }

export interface WorktreeRow {
  id: string
  title: string
  branch: string
  ticket: { key: string; title: string; url: string } | null
  pullRequest: PullView
  sessions: SessionRow[]
  moreSessions?: number
}

export interface Overview {
  worktrees: WorktreeRow[]
  // Pass back as cursor for the next page; absent on the last page.
  next?: string
}

export interface SpaceOverview extends Overview {
  space: { id: string; name: string }
}

// Words or an email address that would tell an agent about accounts, limits or sign-in;
// such an error is withheld.
const NAMES_ACCESS =
  /\b(?:limits?|quotas?|accounts?|usage|subscriptions?|billing|credits?|rate|sign(?:ed)?[- ]?(?:in|out)|log(?:ged)?[- ]?(?:in|out)|auth\w*)\b|\S+@\S+\.\w+/i

function cut(text: string, max: number): string {
  const single = text.replace(/\s+/gu, ' ').trim()
  return single.length > max ? `${single.slice(0, max - 1)}…` : single
}

// Matching the text is the one rule: an error kept as text has lost the data a classifier reads.
function failedWhy(error: string | undefined): string {
  return error === undefined || NAMES_ACCESS.test(error)
    ? tEnglish('comms.overview.failedBare')
    : tEnglish('comms.overview.failed', { error: cut(error, FIELD_MAX_CHARS.reason) })
}

function waitsForMoly(session: Session, live: OverviewLive): boolean {
  return (
    session.pausedUntil !== null ||
    session.limitHit !== null ||
    session.signInWait !== null ||
    session.status === 'queued' ||
    Boolean(live.liveActivities?.[session.id]?.switchingAccount)
  )
}

function sessionState(
  session: Session,
  live: OverviewLive
): Omit<SessionRow, 'id' | 'name' | 'agent'> {
  if (session.archivedAt) return { state: 'done' }
  const request = live.requests.find(({ sessionId }) => sessionId === session.id)
  if (request)
    return {
      state: 'waiting',
      why: tEnglish('comms.overview.permission', {
        title: cut(request.title, FIELD_MAX_CHARS.reason)
      })
    }
  const question = live.quickReplies[session.id] ?? session.pendingQuestion
  if (question)
    return {
      state: 'waiting',
      why: tEnglish('comms.overview.question', {
        question: cut(question.question, FIELD_MAX_CHARS.reason)
      })
    }
  if (waitsForMoly(session, live)) return { state: 'waiting', why: tEnglish('comms.overview.moly') }
  if (session.quitWork) return { state: 'waiting', why: tEnglish('comms.overview.quit') }
  if (session.status === 'running' || session.backgroundWork) return { state: 'working' }
  const wait = session.operatorWait
  if (wait?.reason && wait.count > 0)
    return {
      state: 'waiting',
      why: tEnglish('comms.overview.person', { reason: cut(wait.reason, FIELD_MAX_CHARS.reason) })
    }
  if (session.status === 'error')
    return { state: 'failed', why: failedWhy(live.errors[session.id]) }
  return { state: 'done' }
}

function pullView(pulls: PullsSnapshot, task: Task): PullView {
  const found = worktreePull(pulls.view, task.projectId, task.branch)
  if (found?.kind === 'failed') return { state: 'unreadable' }
  if (found?.kind === 'open') {
    const { pull } = found
    return {
      state: 'open',
      number: pull.number,
      url: pull.url,
      draft: pull.draft,
      checks: pull.checks.state,
      failedChecks: pull.checks.failed,
      review: pull.review,
      conflict: pull.conflict,
      unresolvedComments: pull.unresolved
    }
  }
  return pulls.read.has(task.projectId) ? { state: 'none' } : { state: 'notReadYet' }
}

export function worktreeRow(
  state: AppState,
  live: OverviewLive,
  pulls: PullsSnapshot,
  ctx: CallerContext,
  task: Task
): WorktreeRow {
  // A superseded session lives on in its successor, which is listed instead.
  // Archived sessions come last, so old ones never push live ones past the cap.
  const sessions = state.sessions
    .filter((s) => s.taskId === task.id && !s.removing && !s.supersededBy)
    .sort((a, b) => Number(Boolean(a.archivedAt)) - Number(Boolean(b.archivedAt)))
    .map((session): SessionRow => ({
      id: session.id,
      name: cut(session.name, FIELD_MAX_CHARS.name),
      agent: session.agent,
      ...sessionState(session, live),
      ...(isCallerSession(ctx, session.id) ? { you: true as const } : {})
    }))
  const shown = sessions.slice(0, SESSIONS_PER_WORKTREE)
  return {
    id: task.id,
    title: cut(task.title, FIELD_MAX_CHARS.title),
    branch: cut(task.branch, FIELD_MAX_CHARS.title),
    ticket: task.ticket && {
      key: cut(task.ticket.id, FIELD_MAX_CHARS.name),
      title: cut(task.ticket.title, FIELD_MAX_CHARS.title),
      url: task.ticket.url
    },
    pullRequest: pullView(pulls, task),
    sessions: shown,
    ...(sessions.length > shown.length ? { moreSessions: sessions.length - shown.length } : {})
  }
}

function cursorOffset(cursor: string | undefined): number {
  if (cursor === undefined) return 0
  if (!/^\d{1,9}$/.test(cursor)) throw new Error(tEnglish('comms.overview.badCursor'))
  return Number(cursor)
}

export function spaceOverview(
  state: AppState,
  live: OverviewLive,
  pulls: PullsSnapshot,
  ctx: CallerContext,
  page: { cursor?: string; limit: number }
): SpaceOverview {
  const name = state.spaces.find(({ id }) => id === ctx.spaceId)?.name ?? ''
  const space = { id: ctx.spaceId, name: cut(name, FIELD_MAX_CHARS.name) }
  const projects = new Set(
    state.projects.filter(({ spaceId }) => spaceId === ctx.spaceId).map(({ id }) => id)
  )
  const tasks = state.tasks.filter(({ projectId }) => projects.has(projectId))
  const offset = cursorOffset(page.cursor)
  const worktrees: WorktreeRow[] = []
  // Brackets and the commas between rows count too.
  let chars = 2
  for (const task of tasks.slice(offset, offset + page.limit)) {
    const row = worktreeRow(state, live, pulls, ctx, task)
    chars += JSON.stringify(row).length + (worktrees.length > 0 ? 1 : 0)
    if (worktrees.length > 0 && chars > OVERVIEW_MAX_CHARS) break
    worktrees.push(row)
  }
  const end = offset + worktrees.length
  return end < tasks.length ? { space, worktrees, next: String(end) } : { space, worktrees }
}
