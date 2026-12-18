import type { AppState, JiraAccount } from '../../shared/types'
import { spaceJiraAccount } from '../../shared/jira'
import { byId } from '../../shared/by-id'
import { LocalizedError } from '../../shared/localized-error'
import { t } from '../../renderer/src/strings/t'
import { HEADER_SECRET_ACCOUNT } from '../identity'
import { readSecret } from '../secrets/owned'

export interface JiraCredential {
  site: string
  email: string
  token: string
}

export function jiraToken(raw: string): string {
  const token = raw.trim()
  if (!token) throw new Error(t('jira.accounts.tokenEmpty'))
  if (token.length > 1024 || !/^[\x21-\x7e]+$/.test(token))
    throw new Error(t('jira.accounts.tokenMalformed'))
  return token
}

export function jiraEmail(raw: string): string {
  const email = raw.trim()
  // Basic auth splits email:token at the first colon.
  if (email.length > 254 || !/^[^\s@:\p{Cc}]+@[^\s@:\p{Cc}]+$/u.test(email))
    throw new Error(t('jira.accounts.badEmail'))
  return email
}

export function jiraAccountFor(state: AppState, projectId: string): JiraAccount | null {
  return spaceJiraAccount(state, byId(state.projects, projectId, 'project').spaceId)
}

export async function readJiraCredential(
  account: JiraAccount,
  read: typeof readSecret = readSecret
): Promise<JiraCredential | null> {
  const stored = await read(account.secretRef, HEADER_SECRET_ACCOUNT).catch(() => {
    throw new LocalizedError('jira.tools.keyUnreadable')
  })
  return stored ? { site: account.site, email: account.email, token: jiraToken(stored) } : null
}

export async function withProjectJiraCredential<T>(
  state: AppState,
  projectId: string,
  run: (credential: JiraCredential) => Promise<T>,
  read: typeof readSecret = readSecret
): Promise<T> {
  const account = jiraAccountFor(state, projectId)
  if (!account) throw new LocalizedError('jira.tools.noKey')
  const credential = await readJiraCredential(account, read)
  if (!credential) throw new LocalizedError('jira.tools.noKey')
  return run(credential)
}
