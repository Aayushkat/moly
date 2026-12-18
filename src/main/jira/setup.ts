import type { AppState, TicketSourceSetup } from '../../shared/types'
import { JIRA_FILTER_MAX, spaceJiraAccount } from '../../shared/jira'
import { t } from '../../renderer/src/strings/t'
import { ticketCountMessage } from '../tickets/count-message'
import { byId } from '../../shared/by-id'
import { LocalizedError } from '../../shared/localized-error'
import { readSecret } from '../secrets/owned'
import type { StateStore } from '../store'
import { JiraForbidden, JiraKeyRejected, JiraReplyRefused } from './api'
import { JIRA_LISTED, jiraListError, listSpaceJiraTickets } from '../tickets/jira'

export interface JiraSetupDeps {
  store: StateStore
  readSecret?: typeof readSecret
  fetchImpl?: typeof fetch
}

export async function jiraSetup(d: JiraSetupDeps, spaceId: string): Promise<TicketSourceSetup> {
  const state = d.store.get()
  const space = byId(state.spaces, spaceId, 'space')
  const account = spaceJiraAccount(state, spaceId)
  const result: TicketSourceSetup = {
    account: account?.label ?? null,
    key: { status: 'pending', message: t('jira.key.none') },
    tickets: { status: 'pending', message: t('jira.source.waiting'), count: null },
    ready: false
  }
  if (!account) return result
  try {
    const count = (await listSpaceJiraTickets(account, space.jiraFilter, d)).length
    const message = ticketCountMessage('jira', count, JIRA_LISTED)
    result.key = { status: 'passed', message: t('jira.key.accepted', { site: account.label }) }
    result.tickets = { status: 'passed', count, message }
    result.ready = true
  } catch (error) {
    const message = jiraListError(error, account.label)
    if (
      error instanceof LocalizedError ||
      error instanceof JiraKeyRejected ||
      error instanceof JiraForbidden
    ) {
      result.key = { status: 'failed', message }
      return result
    }
    // Jira judges a filter only after it accepted the token.
    result.key =
      error instanceof JiraReplyRefused
        ? { status: 'passed', message: t('jira.key.accepted', { site: account.label }) }
        : { status: 'pending', message: t('jira.key.stored', { site: account.label }) }
    result.tickets = { status: 'failed', count: null, message }
  }
  return result
}

export function setJiraFilter(state: AppState, spaceId: string, filter: string | null): void {
  const jql = filter?.trim() ?? ''
  if (jql.length > JIRA_FILTER_MAX)
    throw new LocalizedError('jira.source.tooLong', { max: JIRA_FILTER_MAX })
  byId(state.spaces, spaceId, 'space').jiraFilter = jql || null
}
