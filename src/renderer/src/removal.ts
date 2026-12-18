import type { AppState, BackgroundItem, CliCheck, Session } from '../../shared/types'
import { agentLogUnnamed, previousSessions } from '../../shared/sessions'
import { isLiveState } from '../../shared/background'
import { agentName } from './format'

export interface RemovalSummary {
  agent: string
  task: string
  previous: number
  background: number
  helpers: boolean
  hasLog: boolean
  logUnnamed: string | null
  unverified: string | null
  openElsewhere: boolean
}

export function removalSummary(
  state: AppState,
  session: Session,
  background: BackgroundItem[],
  cliCheck: CliCheck | null
): RemovalSummary {
  const previous = !session.supersededBy ? previousSessions(state.sessions, session.id) : []
  const sessions = [session, ...previous]
  const logs = sessions.filter(
    (item) => item.acpSessionId !== null && !agentLogUnnamed(state, item)
  )
  const unnamed = sessions.find((item) => agentLogUnnamed(state, item))
  const unverified = logs.find(
    (item) =>
      cliCheck &&
      item.agent !== 'grok' &&
      cliCheck.current[item.agent] !== state.cliVerified[item.agent]
  )
  return {
    agent: session.name,
    task: state.tasks.find(({ id }) => id === session.taskId)?.title ?? '',
    previous: previous.length,
    background: background.filter((item) => isLiveState(item.state)).length,
    helpers: state.sessions.some((item) =>
      sessions.some(({ id }) => id === item.spawnedBySessionId)
    ),
    hasLog: logs.length > 0,
    logUnnamed: unnamed ? agentName(unnamed.agent) : null,
    unverified: unverified ? agentName(unverified.agent) : null,
    openElsewhere: logs.some((item) => item.agent === 'claude' && item.accountId === null)
  }
}
