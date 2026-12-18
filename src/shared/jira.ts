import type { AppState, JiraAccount } from './types'

export const DEFAULT_JIRA_FILTER =
  'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC'
export const JIRA_FILTER_MAX = 2000
export const JIRA_KEY = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/

export function spaceJiraAccount(state: AppState, spaceId: string): JiraAccount | null {
  const space = state.spaces.find(({ id }) => id === spaceId)
  return state.jiraAccounts.find(({ id }) => id === space?.identity.jiraAccountId) ?? null
}
