import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { AppState } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { KeyedAccounts, type KeyedAccountDeps } from '../secrets/keyed-accounts'
import {
  jiraClient,
  jiraSite,
  JiraBusy,
  JiraForbidden,
  JiraKeyRejected,
  JiraNotFound,
  JiraRefused,
  type JiraClient
} from './api'
import { jiraEmail, jiraToken, type JiraCredential } from './credentials'

// Parsing the fields is the check: only Jira answers both with them.
const myself = z.object({ accountId: z.string().min(1) })
const serverInfo = z.object({ baseUrl: z.string().min(1) })

function identityError(error: unknown): Error {
  if (error instanceof JiraKeyRejected) return new Error(t('jira.accounts.rejected'))
  if (error instanceof JiraForbidden || error instanceof JiraRefused)
    return new Error(t('jira.accounts.refused'))
  if (error instanceof JiraNotFound) return new Error(t('jira.accounts.notJira'))
  if (error instanceof JiraBusy) return new Error(t('jira.api.busy'))
  return new Error(t('jira.accounts.failed'))
}

interface Deps extends KeyedAccountDeps {
  client?: (credential: JiraCredential) => JiraClient
}

export class JiraAccounts {
  private readonly keyed: KeyedAccounts

  constructor(private readonly d: Deps) {
    this.keyed = new KeyedAccounts(d, 'jiraAccounts', {
      unknown: 'errors.identity.jiraAccountUnknown',
      saveFailed: 'jira.accounts.saveFailed',
      cleanupFailed: 'jira.accounts.cleanupFailed'
    })
  }

  private async verify(credential: JiraCredential): Promise<void> {
    try {
      const client =
        this.d.client?.(credential) ??
        jiraClient(credential.site, credential.email, credential.token, {
          signal: AbortSignal.timeout(10_000)
        })
      await client('GET', '/myself', undefined, myself)
      await client('GET', '/serverInfo', undefined, serverInfo)
    } catch (error) {
      throw identityError(error)
    }
  }

  add(site: string, email: string, token: string): Promise<AppState> {
    return this.keyed.serial(async () => {
      const origin = jiraSite(site.trim())
      if (!origin) throw new Error(t('jira.api.badSite'))
      const credential = { site: origin, email: jiraEmail(email), token: jiraToken(token) }
      await this.verify(credential)
      const id = randomUUID()
      const secretRef = `molylab:jira:${id}`
      return this.keyed.save(id, secretRef, credential.token, (state) => {
        state.jiraAccounts.push({
          id,
          label: new URL(origin).host,
          site: origin,
          email: credential.email,
          secretRef,
          createdAt: new Date().toISOString()
        })
      })
    })
  }

  remove(id: string): Promise<AppState> {
    return this.keyed.remove(id)
  }
}
