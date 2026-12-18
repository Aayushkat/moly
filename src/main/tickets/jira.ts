import { z } from 'zod'
import type { JiraAccount, Ticket } from '../../shared/types'
import { LocalizedError } from '../../shared/localized-error'
import { readSecret } from '../secrets/owned'
import { DEFAULT_JIRA_FILTER, JIRA_KEY } from '../../shared/jira'
import { t } from '../../renderer/src/strings/t'
import {
  JiraBusy,
  JiraForbidden,
  JiraKeyRejected,
  JiraNotFound,
  JiraRefused,
  JiraReplyRefused,
  JiraUnavailable,
  jiraClient
} from '../jira/api'
import { readJiraCredential, type JiraCredential } from '../jira/credentials'

export const JIRA_LISTED = 50

const searchReply = z.object({
  issues: z.array(
    z.object({
      key: z.string().regex(JIRA_KEY),
      fields: z.object({
        summary: z.string(),
        description: z.string().nullish(),
        status: z.object({ name: z.string() })
      })
    })
  )
})

// Jira Cloud serves search only at /search/jql; the first page holds the newest JIRA_LISTED.
export async function listJiraTickets(
  credential: JiraCredential,
  filter: string | null,
  o: { fetchImpl?: typeof fetch } = {}
): Promise<Ticket[]> {
  const client = jiraClient(credential.site, credential.email, credential.token, {
    fetchImpl: o.fetchImpl,
    signal: AbortSignal.timeout(10_000)
  })
  const reply = await client(
    'POST',
    '/search/jql',
    {
      jql: filter ?? DEFAULT_JIRA_FILTER,
      maxResults: JIRA_LISTED,
      fields: ['summary', 'description', 'status']
    },
    searchReply
  )
  return reply.issues.map((issue) => ({
    provider: 'jira',
    id: issue.key,
    title: issue.fields.summary,
    body: issue.fields.description ?? '',
    url: `${credential.site}/browse/${issue.key}`,
    state: issue.fields.status.name
  }))
}

export async function listSpaceJiraTickets(
  account: JiraAccount,
  filter: string | null,
  o: { readSecret?: typeof readSecret; fetchImpl?: typeof fetch } = {}
): Promise<Ticket[]> {
  const credential = await readJiraCredential(account, o.readSecret)
  if (!credential) throw new LocalizedError('jira.key.missing', { site: account.label })
  return listJiraTickets(credential, filter, o)
}

// Jira's own message names what is wrong with a filter; the client has already redacted it.
export function jiraListError(error: unknown, site: string): string {
  if (error instanceof JiraKeyRejected || error instanceof JiraForbidden)
    return t('tickets.jiraRejected', { site })
  if (error instanceof JiraReplyRefused) return t('tickets.jiraRefused', { message: error.message })
  if (error instanceof JiraBusy) return t('jira.api.busy')
  if (error instanceof LocalizedError) return error.message
  if (!(
    error instanceof JiraRefused ||
    error instanceof JiraNotFound ||
    error instanceof JiraUnavailable
  ))
    console.error('Listing Jira issues failed', error)
  return t('tickets.jiraFailed')
}
