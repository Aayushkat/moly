import type { ScheduleOutcome, ScheduleRun, Session } from './types'

export type RunState = ScheduleOutcome | 'unopened'

// What became of a run as the person sees it and the pause counts it: a started run whose session
// stopped with an error failed, and one that finished unread was not opened. A started run still
// working, or whose session was removed, stays started.
export function runState(run: ScheduleRun, sessions: Session[]): RunState {
  if (run.outcome !== 'started') return run.outcome
  const session = sessions.find(({ id }) => id === run.sessionId)
  if (!session || session.status === 'running' || session.status === 'queued') return 'started'
  if (session.status === 'error') return 'failed'
  return session.unread ? 'unopened' : 'started'
}
