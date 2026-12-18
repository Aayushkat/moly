import { isLiveSession, latestSuccessor } from './sessions'
import { isRecord } from './record'
import type { AppState, RememberedSelection, Session } from './types'

export function validSelection(value: unknown): value is RememberedSelection {
  if (!isRecord(value)) return false
  const id = (candidate: unknown): boolean => typeof candidate === 'string' && candidate.length > 0
  return (
    (value.spaceId === null || id(value.spaceId)) &&
    ((value.sessionId === null && value.taskId === null) ||
      (id(value.sessionId) && id(value.taskId)))
  )
}

export function rememberOpenedSession(opened: string[], sessionId: string | null): string[] {
  return sessionId ? [sessionId, ...opened.filter((id) => id !== sessionId)] : opened
}

type SessionScope = { spaceId: string } | { taskId: string }

export function lastOpenedSession(
  state: AppState,
  opened: string[],
  scope: SessionScope,
  fallback = true
): string | null {
  const { remembered, rest } = viewOrder(scopeSessions(state, scope), opened)
  return (remembered[0] ?? (fallback ? rest[0] : undefined))?.id ?? null
}

// The space's live sessions, most recently viewed first, then the rest by agent activity.
export function switcherOrder(state: AppState, viewed: string[], spaceId: string): string[] {
  const { remembered, rest } = viewOrder(scopeSessions(state, { spaceId }), viewed)
  return [...remembered, ...rest].map(({ id }) => id)
}

function scopeSessions(state: AppState, scope: SessionScope): Session[] {
  const tasks = new Set(
    state.tasks
      .filter((task) =>
        'taskId' in scope
          ? task.id === scope.taskId
          : state.projects.some(
              (project) => project.id === task.projectId && project.spaceId === scope.spaceId
            )
      )
      .map(({ id }) => id)
  )
  return state.sessions.filter((session) => tasks.has(session.taskId))
}

// A remembered id that was compacted stands for its live successor, which is listed once.
function viewOrder(
  sessions: Session[],
  history: string[]
): { remembered: Session[]; rest: Session[] } {
  const live = sessions.filter((session) => isLiveSession(session))
  const remembered = new Set<Session>()
  for (const id of history) {
    const session = latestSuccessor(sessions, id)
    if (session && live.includes(session)) remembered.add(session)
  }
  const rest = live
    .filter((session) => !remembered.has(session))
    .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
  return { remembered: [...remembered], rest }
}
