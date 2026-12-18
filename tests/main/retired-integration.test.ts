import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanRetiredSecret } from '../../src/main/retired-integration'
import { macKeychainStore, setSecurityRunner } from '../../src/main/secrets/mac-keychain'
import { setOwnedSecretStore } from '../../src/main/secrets/owned'
import { defaultState, StateStore } from '../../src/main/store'
import { t } from '../../src/renderer/src/strings/t'

let directory: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'moly-retired-'))
  setOwnedSecretStore(macKeychainStore())
  setSecurityRunner(async () => {
    throw new Error('Unexpected keychain access')
  })
})
afterEach(() => {
  setOwnedSecretStore(null)
  setSecurityRunner(null)
  rmSync(directory, { recursive: true, force: true })
})

it.each([0, 44])(
  'deletes the Telegram token once, including a missing item (exit %s)',
  async (code) => {
    const run = vi.fn(async () => ({ code, stdout: '', stderr: '' }))
    setSecurityRunner(run)
    await cleanRetiredSecret(directory)
    await cleanRetiredSecret(directory)
    expect(run).toHaveBeenCalledExactlyOnceWith([
      'delete-generic-password',
      '-s',
      'molylab:telegram:bot',
      '-a',
      'token'
    ])
  }
)

it('reports deletion failure and retries on the next launch', async () => {
  const run = vi.fn(async () => ({ code: 1, stdout: '', stderr: 'denied' }))
  setSecurityRunner(run)
  await expect(cleanRetiredSecret(directory)).rejects.toThrow(
    t('errors.retiredSecretCleanupFailed')
  )
  run.mockResolvedValue({ code: 0, stdout: '', stderr: '' })
  await cleanRetiredSecret(directory)
  await cleanRetiredSecret(directory)
  expect(run).toHaveBeenCalledTimes(2)
})

it.each([null, { enabled: true, chatId: 42, content: 'full' }, 'malformed'])(
  'drops retired fields from saved settings and every space: %j',
  async (telegram) => {
    const state = defaultState()
    const legacy = {
      ...state,
      settings: { ...state.settings, telegram },
      spaces: [state.spaces[0], { ...state.spaces[0], id: 'second', slug: 'second' }].map(
        (space) => ({ ...space, telegram })
      )
    }
    const file = join(directory, 'state.json')
    writeFileSync(file, JSON.stringify(legacy))
    const store = new StateStore(file)
    expect(store.recoveredFrom).toBeNull()
    expect(store.get().settings).not.toHaveProperty('telegram')
    for (const space of store.get().spaces) expect(space).not.toHaveProperty('telegram')
    await store.flush()
    expect(readFileSync(file, 'utf8')).not.toMatch(/telegram/i)
    const reloaded = new StateStore(file)
    expect(reloaded.get()).toEqual(store.get())
    await reloaded.flush()
  }
)

it('keeps Telegram code, UI, contracts, fixtures and tests removed outside this migration', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  expect(existsSync(join(root, 'src/main/telegram'))).toBe(false)
  const allowed = new Set([
    'src/main/retired-integration.ts',
    'tests/main/retired-integration.test.ts'
  ])
  const matches: string[] = []
  for (const area of ['src', 'tests', 'e2e']) {
    for (const entry of readdirSync(join(root, area), {
      recursive: true,
      withFileTypes: true
    })) {
      if (!entry.isFile()) continue
      const file = relative(root, join(entry.parentPath, entry.name))
      if (allowed.has(file)) continue
      if (/telegram/i.test(file) || /telegram/i.test(readFileSync(join(root, file), 'utf8')))
        matches.push(file)
    }
  }
  expect(matches).toEqual([])
})
