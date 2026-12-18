import { startsWindow } from '../../shared/limit-windows'
import type { AiAccount, Settings } from '../../shared/types'

export function migrateWindowStart(
  accounts: AiAccount[],
  settings: Pick<Settings, 'startWindowForNewAccounts' | 'windowStartMigrated'>
): void {
  if (settings.windowStartMigrated) return
  for (const account of accounts) if (startsWindow(account.vendor)) account.startWindow = true
  settings.startWindowForNewAccounts = true
  settings.windowStartMigrated = true
}
