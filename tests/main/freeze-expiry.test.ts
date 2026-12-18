import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FreezeExpiry } from '../../src/main/accounts/freeze-expiry'
import { StateStore } from '../../src/main/store'
import type { AccountFreeze } from '../../src/shared/types'

vi.mock('electron', () => ({ app: { getPath: () => '/app/data' } }))

let dir: string
let store: StateStore
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-16T12:00:00Z'))
  dir = mkdtempSync(join(tmpdir(), 'freeze-expiry-'))
  store = new StateStore(join(dir, 'state.json'))
})
afterEach(async () => {
  vi.useRealTimers()
  await store.flush()
  rmSync(dir, { recursive: true, force: true })
})

function freezeAccount(freeze: AccountFreeze): void {
  store.update((draft) => {
    draft.aiAccounts.push({
      id: 'a',
      vendor: 'claude',
      label: 'A',
      email: null,
      configDir: '/a',
      createdAt: '',
      freeze
    })
  })
}

it('unfreezes an account at its reset and leaves no timer behind', () => {
  freezeAccount({ spaceId: null, until: '2026-11-16T14:00:00Z' })
  const expiry = new FreezeExpiry({ store })
  expiry.reconcile()
  vi.advanceTimersByTime(2 * 3_600_000 - 1)
  expect(store.get().aiAccounts[0].freeze).toBeDefined()
  vi.advanceTimersByTime(1)
  expect(store.get().aiAccounts[0].freeze).toBeUndefined()
  expect(vi.getTimerCount()).toBe(0)
})

it('unfreezes at load a reset that passed while the app was closed', () => {
  freezeAccount({ spaceId: 's', until: '2026-11-16T11:00:00Z' })
  new FreezeExpiry({ store }).reconcile()
  expect(store.get().aiAccounts[0].freeze).toBeUndefined()
})

it('keeps a freeze until unfrozen and stops its timer on stop', () => {
  freezeAccount({ spaceId: null, until: null })
  const expiry = new FreezeExpiry({ store })
  expiry.reconcile()
  expect(vi.getTimerCount()).toBe(0)
  store.update((draft) => {
    draft.aiAccounts[0].freeze = { spaceId: null, until: '2026-11-17T00:00:00Z' }
  })
  expiry.reconcile()
  expect(vi.getTimerCount()).toBe(1)
  expiry.stop()
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(24 * 3_600_000)
  expect(store.get().aiAccounts[0].freeze).toBeDefined()
})
