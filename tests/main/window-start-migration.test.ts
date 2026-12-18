import { expect, it } from 'vitest'
import { migrateWindowStart } from '../../src/main/accounts/window-start-migration'
import type { AiAccount } from '../../src/shared/types'

const account = (vendor: AiAccount['vendor'], startWindow?: boolean): AiAccount => ({
  id: vendor,
  vendor,
  label: vendor,
  configDir: `/${vendor}`,
  email: null,
  createdAt: '',
  ...(startWindow === undefined ? {} : { startWindow })
})

it('turns the switch on for Claude accounts once and leaves Codex and Grok alone', () => {
  const accounts = [account('claude', false), account('codex'), account('grok')]
  const settings = { startWindowForNewAccounts: false, windowStartMigrated: false }
  migrateWindowStart(accounts, settings)
  expect(accounts.map((a) => a.startWindow)).toEqual([true, undefined, undefined])
  expect(settings).toEqual({ startWindowForNewAccounts: true, windowStartMigrated: true })
})

it('does nothing once the marker is set', () => {
  const accounts = [account('claude', false)]
  const settings = { startWindowForNewAccounts: false, windowStartMigrated: true }
  migrateWindowStart(accounts, settings)
  expect(accounts[0].startWindow).toBe(false)
  expect(settings.startWindowForNewAccounts).toBe(false)
})
