import { readSecret } from '../secrets/owned'
import { HEADER_SECRET_ACCOUNT } from '../identity'
import { t } from '../../renderer/src/strings/t'

export type LinearCredential = string

export function linearBearerKey(raw: string): string {
  const key = raw
    .trim()
    .replace(/^Bearer(?:\s+|$)/i, '')
    .trim()
  if (!key) throw new Error(t('errors.linear.keyEmpty'))
  if (key.length > 1024 || /\p{Cc}/u.test(raw) || !/^[\x21-\x7e]+$/.test(key))
    throw new Error(t('errors.linear.keyMalformed'))
  return key
}

export async function readLinearCredential(ref: string, read = readSecret): Promise<string | null> {
  const stored = await read(ref, HEADER_SECRET_ACCOUNT)
  return stored ? linearBearerKey(stored) : null
}
