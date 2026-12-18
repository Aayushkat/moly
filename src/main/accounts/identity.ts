import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import type { Vendor } from '../../shared/types'
import { unlessCode } from '../errno'
import { isRecord } from '../../shared/record'

export interface AccountIdentity {
  accountId: string | null
  email: string | null
  organisation: string | null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

export async function readAccountIdentity(vendor: Vendor, dir: string): Promise<AccountIdentity> {
  // Grok's auth.json is never read, so a Grok account has no identity to compare.
  if (vendor === 'grok') return { accountId: null, email: null, organisation: null }
  try {
    const raw = await unlessCode(
      'ENOENT',
      null,
      readFile(join(dir, vendor === 'codex' ? 'auth.json' : '.claude.json'), 'utf8')
    )
    const data: unknown = raw === null ? {} : JSON.parse(raw)
    if (!isRecord(data)) throw new Error()
    if (vendor === 'claude') {
      const account = isRecord(data.oauthAccount) ? data.oauthAccount : {}
      return {
        accountId: null,
        email: text(account.emailAddress),
        organisation: text(account.organizationUuid)
      }
    }
    const tokens = isRecord(data.tokens) ? data.tokens : {}
    let accountId = text(tokens.account_id)
    if (accountId === null && typeof tokens.id_token === 'string') {
      const payload = tokens.id_token.split('.')[1]
      const claims: unknown = payload
        ? JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
        : {}
      const auth = isRecord(claims) ? claims['https://api.openai.com/auth'] : null
      if (isRecord(auth)) accountId = text(auth.chatgpt_account_id)
    }
    return { accountId, email: null, organisation: null }
  } catch {
    // The parse error is dropped on purpose: its message quotes parts of the credential file.
    throw new Error(t('errors.accountIdentityUnreadable'))
  }
}

export function sameAccount(vendor: Vendor, a: AccountIdentity, b: AccountIdentity): boolean {
  if (vendor === 'codex') return a.accountId !== null && a.accountId === b.accountId
  return (
    a.email !== null &&
    b.email !== null &&
    a.email.toLowerCase() === b.email.toLowerCase() &&
    (a.organisation === null || b.organisation === null || a.organisation === b.organisation)
  )
}
