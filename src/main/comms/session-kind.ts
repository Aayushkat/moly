import type { AppState, Session } from '../../shared/types'
import { orchestratorConversation } from '../orchestrator/flow'

export type SessionKind = 'plain' | 'orchestrator' | 'planner' | 'checker'

export function sessionKind(
  state: AppState,
  session: Session | undefined,
  recorded: string | null
): SessionKind {
  if (session?.checker) return 'checker'
  if (session?.planner) return 'planner'
  return orchestratorConversation(state, recorded) === session?.id && session !== undefined
    ? 'orchestrator'
    : 'plain'
}
