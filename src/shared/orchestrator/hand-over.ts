import { isLiveSession } from '../sessions'
import type { Session } from '../types'

// What the orchestrator takes: one session's work, on a branch and folder of its own, or the task's
// whole branch, whose folder and every session go once it merges.
export const HAND_OVER_WAYS = ['session', 'branch'] as const
export type HandOverWay = (typeof HAND_OVER_WAYS)[number]

// The session a hand-over carries on: the one open in the task, else the one mid-turn, else the
// latest used.
export function handOverCandidate(
  sessions: readonly Session[],
  taskId: string,
  openId: string | null
): Session | undefined {
  const live = sessions.filter((session) => session.taskId === taskId && isLiveSession(session))
  return (
    live.find(({ id }) => id === openId) ??
    live.sort(
      (a, b) =>
        Number(b.status === 'running') - Number(a.status === 'running') ||
        b.lastActiveAt.localeCompare(a.lastActiveAt)
    )[0]
  )
}
