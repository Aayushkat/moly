import type { AppState } from '../../shared/types'

export type SingleAccountKey =
  'grokAccountId' | 'githubAccountId' | 'linearAccountId' | 'jiraAccountId' | 'higgsfieldAccountId'

// The accounts a space or project can pick for a field that holds one account, as [id, name].
export function singleAccountOptions(state: AppState, key: SingleAccountKey): [string, string][] {
  switch (key) {
    case 'grokAccountId':
      return state.aiAccounts.filter((a) => a.vendor === 'grok').map((a) => [a.id, a.label])
    case 'githubAccountId':
      return state.githubAccounts.map((a) => [a.id, a.login])
    case 'linearAccountId':
      return state.linearAccounts.map((a) => [a.id, `${a.label} · ${a.email ?? ''}`])
    case 'jiraAccountId':
      return state.jiraAccounts.map((a) => [a.id, `${a.label} · ${a.email}`])
    case 'higgsfieldAccountId':
      return state.higgsfieldAccounts.map((a) => [a.id, a.label])
  }
}
