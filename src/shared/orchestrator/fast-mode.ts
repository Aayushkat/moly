import type { SessionConfigOption } from '@agentclientprotocol/sdk'
import { FAST_OPTION, offersChoice } from '../config-options'
import { LocalizedError } from '../localized-error'
import { windowStarts } from '../limit-windows'
import type { FastMode } from './state'
import { isLiveSession } from '../sessions'
import { defaultLimitId, type AppState, type LimitSnapshot, type Session } from '../types'

// The live sessions of the project's orchestrator work: every session of a task the orchestrator
// started (its builder, those that carry it on, their checkers), and in the home worktree the
// planners and the checkers of their plans, never the orchestrator's own conversation.
export function workSessions(state: AppState, projectId: string): Session[] {
  const tasks = new Map(
    state.tasks.filter((task) => task.projectId === projectId).map((task) => [task.id, task])
  )
  const planners = new Set(state.sessions.filter(({ planner }) => planner).map(({ id }) => id))
  return state.sessions.filter((session) => {
    const task = tasks.get(session.taskId)
    if (!task || !isLiveSession(session)) return false
    if (task.builderSessionId !== undefined) return true
    return (
      task.orchestratorHome === true &&
      (session.planner === true ||
        (session.checker !== undefined &&
          session.spawnedBySessionId !== null &&
          planners.has(session.spawnedBySessionId)))
    )
  })
}

// Fast mode cannot last until the weekly reset while no reset time is known for the work.
export class NoFastModeReset extends LocalizedError {
  constructor() {
    super('orchestrator.fastMode.noReset')
  }
}

// The sessions whose running agent offers no fast mode and go on as usual. An agent that is not
// running reports no choices yet; it takes fast mode as it starts, if it has one.
export function withoutFastMode(
  sessions: readonly Session[],
  optionsOf: (sessionId: string) => SessionConfigOption[]
): Session[] {
  return sessions.filter(({ id }) => {
    const options = optionsOf(id)
    return options.length > 0 && !offersChoice(options, FAST_OPTION, 'on')
  })
}

// The soonest weekly limit reset still ahead among the accounts the sessions run on; null when
// none is known.
export function nearestWeeklyReset(
  sessions: readonly Session[],
  snapshot: (limitId: string) => LimitSnapshot | null,
  now: number
): string | null {
  const resets = sessions.flatMap((session) => {
    const known = snapshot(session.accountId ?? defaultLimitId(session.agent))
    return known
      ? windowStarts(known).flatMap(({ window, at }) =>
          window === 'weekly' && at > now ? [at] : []
        )
      : []
  })
  return resets.length > 0 ? new Date(Math.min(...resets)).toISOString() : null
}

export function fastModeEnd(fastMode: FastMode | null): number | null {
  return fastMode?.until ? Date.parse(fastMode.until) : null
}

// Past its reset, fast mode is over though the clock may not have turned it off yet.
export function fastModeOver(fastMode: FastMode | null, now: number): boolean {
  const end = fastModeEnd(fastMode)
  return end !== null && end <= now
}
