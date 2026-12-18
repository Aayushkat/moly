import { ACCOUNT_NAME_MAX_CHARS, type AiAccount, type Vendor } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

export function defaultAccountName(accounts: AiAccount[], vendor: Vendor): string {
  const used = accounts.filter((account) => account.vendor === vendor)
  for (let n = 1; ; n++) {
    const name = t('accounts.defaultLabel', { vendor: t(`vendor.${vendor}`), n })
    if (!used.some((account) => sameName(account.label, name))) return name
  }
}

export function accountName(
  accounts: AiAccount[],
  vendor: Vendor,
  value: string,
  id?: string
): string {
  const name = value.trim()
  if (!name) throw new Error(t('errors.accountNameEmpty'))
  if (/\p{Cc}/u.test(name)) throw new Error(t('errors.accountNameUnreadable'))
  if ([...name].length > ACCOUNT_NAME_MAX_CHARS)
    throw new Error(t('errors.accountNameTooLong', { max: ACCOUNT_NAME_MAX_CHARS }))
  if (
    accounts.some(
      (account) => account.vendor === vendor && account.id !== id && sameName(account.label, name)
    )
  )
    throw new Error(t('errors.accountNameTaken'))
  return name
}

export function migrateAccountNames(accounts: AiAccount[]): void {
  const legacy = accounts.filter(
    (account) =>
      account.nameVersion !== 1 &&
      (account.label === account.email ||
        new RegExp(`^${t(`vendor.${account.vendor}`)} account [1-9]\\d*$`).test(account.label))
  )
  const reserved = accounts.filter((account) => !legacy.includes(account))
  for (const account of legacy) {
    account.label = defaultAccountName(reserved, account.vendor)
    reserved.push(account)
  }
  for (const account of accounts) account.nameVersion = 1
}
