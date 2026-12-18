import type { AppState, Session } from '../../shared/types'
import { agentLogUnnamed } from '../../shared/sessions'
import { accountDir } from '../accounts/folders'
import { historyBaseFor } from '../accounts/history-share'

export interface ClaudeHome {
  dir: string
  historyBase: string
  account: boolean
}
export type AgentLogTarget =
  | { agent: 'claude'; id: string; historyBase: string }
  | { agent: 'codex'; id: string; codexHome: string }
  | { agent: 'grok'; id: string; grokHome: string }

export function agentLogTarget(
  state: AppState,
  session: Session,
  o: { claudeBase: string; codexBase: string }
): AgentLogTarget | null {
  if (session.acpSessionId === null || agentLogUnnamed(state, session)) return null
  const id = session.acpSessionId
  const account = state.aiAccounts.find(
    (account) => account.id === session.accountId && account.vendor === session.agent
  )
  if (session.agent === 'codex') {
    return {
      agent: 'codex',
      id,
      codexHome:
        account?.configDir ??
        (session.accountId === null ? o.codexBase : accountDir('codex', session.accountId))
    }
  }
  if (session.agent === 'grok') {
    const grokHome =
      account?.configDir ??
      (session.accountId === null ? null : accountDir('grok', session.accountId))
    return grokHome === null ? null : { agent: 'grok', id, grokHome }
  }
  return {
    agent: 'claude',
    id,
    historyBase: account ? historyBaseFor(state, account) : o.claudeBase
  }
}

export function claudeHomes(historyBase: string, accountDirs: string[]): ClaudeHome[] {
  return [
    { dir: historyBase, historyBase, account: false },
    ...accountDirs
      .filter((dir) => dir !== historyBase)
      .map((dir) => ({ dir, historyBase, account: true }))
  ]
}
