import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'
import { paths } from '../../src/main/paths'
import { probeSpaceStrictHome, setConfigMode, setStrictMode } from '../../src/main/space-isolation'
import { StateStore } from '../../src/main/store'
import { t } from '../../src/renderer/src/strings/t'
import { makeClaudeBase, makeCodexBase } from '../fixtures/config-fixtures'
import { systemPath } from '../fixtures/platform'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))

const AT = '2026-11-10T12:00:00.000Z'
let sandbox: string
const stores: StateStore[] = []

function setup(): { store: StateStore; petId: string; refresh: Mock<() => void> } {
  const store = new StateStore(join(sandbox, 'state.json'))
  stores.push(store)
  const refresh = vi.fn<() => void>()
  const petId = 'pet'
  store.update((state) => {
    const [base] = state.spaces
    state.spaces.push({
      ...structuredClone(base),
      id: petId,
      name: 'Pet',
      slug: 'pet',
      identity: { ...structuredClone(base.identity), claudeAccountIds: ['a1'] }
    })
    base.identity.claudeAccountIds = ['a1']
    state.aiAccounts.push({
      id: 'a1',
      vendor: 'claude',
      label: 'Shared login',
      configDir: join(sandbox, 'accounts', 'a1'),
      email: null,
      createdAt: AT
    })
  })
  return { store, petId, refresh }
}

beforeEach(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'moly-isolation-'))
  await mkdir(join(sandbox, 'real'))
  vi.stubEnv('MOLY_HOME', join(sandbox, 'molylab'))
  vi.stubEnv('MOLY_REAL_HOME', join(sandbox, 'real'))
  vi.stubEnv('MOLY_CLAUDE_BASE', makeClaudeBase(sandbox))
  vi.stubEnv('MOLY_CODEX_BASE', makeCodexBase(sandbox))
})

afterEach(async () => {
  vi.unstubAllEnvs()
  for (const store of stores.splice(0)) await store.flush().catch(() => undefined)
  await rm(sandbox, { recursive: true, force: true })
})

it('refuses strict mode and own config for an account another space uses, changing nothing', async () => {
  const { store, petId, refresh } = setup()
  const deps = {
    store,
    refreshIdentities: refresh,
    shellEnv: async () => ({ PATH: systemPath() }),
    platform: 'mac' as const
  }
  const message = t('isolatedSpace.accountShared', { label: 'Shared login', space: 'Default' })
  await expect(setStrictMode(deps, petId, true)).rejects.toThrow(message)
  await expect(setConfigMode(deps, petId, { mode: 'own', from: 'empty' })).rejects.toThrow(message)
  const pet = store.get().spaces.find(({ id }) => id === petId)
  expect(pet).toMatchObject({ strictMode: false, configMode: 'shared', ownConfigDir: null })
  expect(existsSync(paths.strictHome(petId))).toBe(false)
  expect(existsSync(paths.spaceConfigRoot(petId))).toBe(false)
  expect(refresh).not.toHaveBeenCalled()
})

it('refuses own config for a Grok account another space uses, changing nothing', async () => {
  const { store, petId, refresh } = setup()
  store.update((state) => {
    state.aiAccounts.push({
      id: 'g1',
      vendor: 'grok',
      label: 'Shared Grok',
      configDir: join(sandbox, 'accounts', 'g1'),
      email: null,
      createdAt: AT
    })
    for (const space of state.spaces) {
      space.identity.claudeAccountIds = []
      space.identity.grokAccountId = 'g1'
    }
  })
  const deps = {
    store,
    refreshIdentities: refresh,
    shellEnv: async () => ({ PATH: systemPath() }),
    platform: 'mac' as const
  }
  await expect(setConfigMode(deps, petId, { mode: 'own', from: 'empty' })).rejects.toThrow(
    t('isolatedSpace.accountShared', { label: 'Shared Grok', space: 'Default' })
  )
  expect(store.get().spaces.find(({ id }) => id === petId)).toMatchObject({ configMode: 'shared' })
  expect(refresh).not.toHaveBeenCalled()
})

it('turns strict mode on with a probe and creates the own set once, keeping it in Shared mode', async () => {
  const { store, petId, refresh } = setup()
  store.update((state) => {
    state.spaces[0].identity.claudeAccountIds = []
  })
  const deps = {
    store,
    refreshIdentities: refresh,
    shellEnv: async () => ({
      PATH: systemPath(),
      HOME: join(sandbox, 'real'),
      SHELL: '/bin/zsh'
    }),
    platform: 'mac' as const
  }
  const strict = await setStrictMode(deps, petId, true)
  expect(strict.state.spaces.find(({ id }) => id === petId)?.strictMode).toBe(true)
  expect(strict.probe?.home).toBe(paths.strictHome(petId))

  const own = (await setConfigMode(deps, petId, { mode: 'own', from: 'empty' })).state
  expect(own.spaces.find(({ id }) => id === petId)).toMatchObject({
    configMode: 'own',
    ownConfigDir: paths.spaceConfigRoot(petId)
  })
  expect(existsSync(join(paths.spaceConfigRoot(petId), 'claude', 'skills'))).toBe(true)

  const shared = (await setConfigMode(deps, petId, { mode: 'shared' })).state
  expect(shared.spaces.find(({ id }) => id === petId)).toMatchObject({
    configMode: 'shared',
    ownConfigDir: paths.spaceConfigRoot(petId)
  })

  expect((await setStrictMode(deps, petId, false)).probe).toBeNull()
  expect(store.get().spaces.find(({ id }) => id === petId)?.strictMode).toBe(false)
  expect(refresh).toHaveBeenCalledTimes(4)
})

it('refuses strict mode on Windows, changing nothing, and still turns it off there', async () => {
  const { store, petId, refresh } = setup()
  store.update((state) => {
    state.spaces[0].identity.claudeAccountIds = []
  })
  const deps = {
    store,
    refreshIdentities: refresh,
    shellEnv: async () => ({ PATH: systemPath() }),
    platform: 'windows' as const
  }
  const message = t('errors.strict.notOnWindows')
  await expect(setStrictMode(deps, petId, true)).rejects.toThrow(message)
  await expect(probeSpaceStrictHome(deps, petId)).rejects.toThrow(message)
  expect(store.get().spaces.find(({ id }) => id === petId)?.strictMode).toBe(false)
  expect(existsSync(paths.strictHome(petId))).toBe(false)
  expect(refresh).not.toHaveBeenCalled()

  store.update((state) => {
    const pet = state.spaces.find(({ id }) => id === petId)
    if (pet) pet.strictMode = true
  })
  const off = await setStrictMode(deps, petId, false)
  expect(off.probe).toBeNull()
  expect(off.state.spaces.find(({ id }) => id === petId)?.strictMode).toBe(false)
})
