import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StateStore, parseState } from '../../src/main/store'
import { LinearAccounts } from '../../src/main/linear/accounts'
import { LinearKeyRejected, type LinearClient } from '../../src/main/linear/api'
import { withProjectLinearCredential } from '../../src/main/tickets/tickets'
import { linearServer } from '../fixtures/linear-server'
import { withProjectMcpServers, withSpaceMcpServers } from '../fixtures/mcp'

let dir: string
let store: StateStore
let accounts: LinearAccounts
const values = new Map<string, string>()
const read = vi.fn(async (ref: string) => values.get(ref) ?? null)
const write = vi.fn(async (ref: string, _account: string, value: string) => {
  values.set(ref, value)
})
const del = vi.fn(async (ref: string) => {
  values.delete(ref)
})
const client: LinearClient = async (_query, _variables, schema) =>
  schema.parse({
    viewer: { email: 'operator@example.test' },
    organization: { name: 'Workspace' }
  })
beforeEach(() => {
  vi.clearAllMocks()
  values.clear()
  dir = mkdtempSync(join(tmpdir(), 'linear-accounts-'))
  store = new StateStore(join(dir, 'state.json'))
  accounts = new LinearAccounts({
    store,
    read,
    write,
    delete: del,
    client: () => client,
    refreshIdentities: vi.fn()
  })
})
afterEach(async () => {
  await store.flush()
  rmSync(dir, { recursive: true, force: true })
})
it('validates metadata once and stores several accounts with keys only in Keychain', async () => {
  const key = randomUUID()
  const state = await accounts.add(key)
  await accounts.add(randomUUID())
  expect(store.get().linearAccounts).toHaveLength(2)
  expect(state.linearAccounts[0]).toMatchObject({
    label: 'Workspace',
    email: 'operator@example.test'
  })
  expect(JSON.stringify(state).includes(key)).toBe(false)
  expect(values.get(state.linearAccounts[0].secretRef) === key).toBe(true)
})
it('does not save a rejected key and returns a safe reason', async () => {
  accounts = new LinearAccounts({
    store,
    read,
    write,
    delete: del,
    client: () => async () => {
      throw new LinearKeyRejected()
    },
    refreshIdentities: vi.fn()
  })
  await expect(accounts.add(randomUUID())).rejects.toThrow('rejected')
  expect(write).not.toHaveBeenCalled()
  expect(store.get().linearAccounts).toEqual([])
})
it('resolves only the space account and clears all assignments and the key on removal', async () => {
  const state = await accounts.add(randomUUID())
  const account = state.linearAccounts[0]
  store.update((draft) => {
    draft.spaces[0].identity.linearAccountId = account.id
    draft.spaces.push({
      ...structuredClone(draft.spaces[0]),
      id: 'other',
      identity: { ...draft.spaces[0].identity, linearAccountId: null }
    })
    draft.projects = draft.spaces.map((space) => ({
      id: space.id,
      spaceId: space.id,
      name: space.name,
      slug: space.slug,
      repoPath: '/repo',
      secrets: [],
      overrides: {}
    }))
  })
  const run = vi.fn(async () => 'ok')
  await withProjectLinearCredential(store.get(), state.spaces[0].id, read, run)
  expect(run).toHaveBeenCalledOnce()
  await expect(withProjectLinearCredential(store.get(), 'other', read, run)).rejects.toThrow()
  store.update((draft) => {
    draft.spaces[1].identity.linearAccountId = account.id
  })
  await accounts.remove(account.id)
  expect(store.get().spaces.every((space) => space.identity.linearAccountId === null)).toBe(true)
  expect(values.size).toBe(0)
})
it('migrates and deduplicates legacy space keys without serializing credentials', async () => {
  const key = randomUUID()
  values.set('legacy-one', key)
  values.set('legacy-two', `Bearer ${key}`)
  store.update((draft) => {
    draft.spaces.push({ ...structuredClone(draft.spaces[0]), id: 'other' })
    withSpaceMcpServers(draft, [linearServer('first', 'legacy-one')])
    withSpaceMcpServers(draft, [linearServer('second', 'legacy-two')], 1)
  })
  await accounts.migrate()
  await accounts.migrate()
  const state = store.get()
  expect(state.linearAccounts).toHaveLength(1)
  expect(
    state.spaces.every(
      (space) =>
        space.identity.linearAccountId === state.linearAccounts[0].id &&
        space.mcpServerIds.length === 0
    )
  ).toBe(true)
  expect(state.mcpServers).toEqual([])
  expect(values.size).toBe(1)
  expect(JSON.stringify(state).includes(key)).toBe(false)
})
it('normalizes old states and rejects malformed account and identity fields', () => {
  const state = store.get()
  const legacy = structuredClone(state)
  Reflect.deleteProperty(legacy, 'linearAccounts')
  Reflect.deleteProperty(legacy.spaces[0].identity, 'linearAccountId')
  expect(parseState(JSON.stringify(legacy))?.spaces[0].identity.linearAccountId).toBeNull()
  expect(parseState(JSON.stringify(legacy))?.linearAccounts).toEqual([])
  expect(parseState(JSON.stringify(state))?.linearAccounts).toEqual([])
  expect(parseState(JSON.stringify({ ...state, linearAccounts: [{ id: 'bad' }] }))).toBeNull()
  state.spaces[0].identity = {
    ...state.spaces[0].identity,
    linearAccountId: 42
  } as unknown as (typeof state.spaces)[0]['identity']
  expect(parseState(JSON.stringify(state))).toBeNull()
})

it('queries viewer and organization exactly once before writing the key', async () => {
  const query = vi.fn<(text: string) => void>()
  accounts = new LinearAccounts({
    store,
    read,
    write,
    delete: del,
    client: () => async (text, variables, schema) => {
      query(text)
      return client(text, variables, schema)
    },
    refreshIdentities: vi.fn()
  })
  await accounts.add(randomUUID())
  expect(query).toHaveBeenCalledOnce()
  expect(query.mock.calls[0][0]).toBe('{ viewer { email } organization { name } }')
  expect(query.mock.invocationCallOrder[0]).toBeLessThan(write.mock.invocationCallOrder[0])
})

it('rolls back a failed account save and deletes its staged key', async () => {
  const flush = vi.spyOn(store, 'flush').mockRejectedValueOnce(new Error('Disk unavailable'))
  await expect(accounts.add(randomUUID())).rejects.toThrow('Could not save the Linear account')
  expect(store.get().linearAccounts).toEqual([])
  expect(values.size).toBe(0)
  flush.mockRestore()
})

it('keeps the account and assignments when Keychain refuses removal', async () => {
  const state = await accounts.add(randomUUID())
  const account = state.linearAccounts[0]
  store.update((draft) => {
    draft.spaces[0].identity.linearAccountId = account.id
  })
  del.mockRejectedValueOnce(new Error('Keychain locked'))
  await expect(accounts.remove(account.id)).rejects.toThrow('Could not delete the Linear key')
  expect(store.get().linearAccounts).toEqual([account])
  expect(store.get().spaces[0].identity.linearAccountId).toBe(account.id)
})

it('migrates without contacting Linear even when it is unavailable', async () => {
  values.set('legacy', randomUUID())
  store.update((draft) => withSpaceMcpServers(draft, [linearServer('legacy', 'legacy')]))
  accounts = new LinearAccounts({
    store,
    read,
    write,
    delete: del,
    client: () => async () => {
      throw new Error('Unavailable')
    },
    refreshIdentities: vi.fn()
  })
  await accounts.migrate()
  expect(store.get().linearAccounts[0]).toMatchObject({ email: null, label: 'Not checked yet' })
  expect(store.get().mcpServers).toEqual([])
  expect(store.get().spaces[0].mcpServerIds).toEqual([])
})

it('does not consult Keychain on startup after migration is complete', async () => {
  await accounts.add(randomUUID())
  await accounts.migrate()
  expect(read).not.toHaveBeenCalled()
})

it('moves legacy keys only after saving assignments and restores old state on failure', async () => {
  const key = randomUUID()
  values.set('legacy', key)
  store.update((draft) => withSpaceMcpServers(draft, [linearServer('legacy', 'legacy')]))
  const before = store.get()
  const flush = vi.spyOn(store, 'flush').mockRejectedValueOnce(new Error('Disk unavailable'))
  await expect(accounts.migrate()).rejects.toThrow('Could not finish migrating')
  expect(store.get()).toEqual(before)
  expect(values.size).toBe(1)
  expect(values.has('legacy')).toBe(true)
  flush.mockRestore()
  await accounts.migrate()
  expect(values.has('legacy')).toBe(false)
  expect(store.get().linearAccounts[0].secretRef).toMatch(/^molylab:linear:/)
  expect(new StateStore(join(dir, 'state.json')).get().linearAccounts).toEqual(
    store.get().linearAccounts
  )
})

it('keeps work and personal space credentials separate between projects', async () => {
  const workKey = randomUUID()
  const personalKey = randomUUID()
  await accounts.add(workKey)
  await accounts.add(personalKey)
  const [work, personal] = store.get().linearAccounts
  store.update((state) => {
    state.spaces[0].identity.linearAccountId = work.id
    state.spaces.push({
      ...structuredClone(state.spaces[0]),
      id: 'personal',
      identity: { ...state.spaces[0].identity, linearAccountId: personal.id }
    })
    state.projects = state.spaces.map((space) => ({
      id: space.id,
      spaceId: space.id,
      name: space.name,
      slug: space.slug,
      repoPath: '/repo',
      secrets: [],
      overrides: {}
    }))
  })
  const workProject = store.get().projects[0].id
  expect(
    await withProjectLinearCredential(
      store.get(),
      workProject,
      read,
      async (key) => key === workKey
    )
  ).toBe(true)
  expect(read).toHaveBeenLastCalledWith(work.secretRef, 'header')
  expect(
    await withProjectLinearCredential(
      store.get(),
      'personal',
      read,
      async (key) => key === personalKey
    )
  ).toBe(true)
  await accounts.remove(work.id)
  read.mockClear()
  await expect(
    withProjectLinearCredential(store.get(), workProject, read, async () => undefined)
  ).rejects.toThrow('Linear is not connected')
  expect(read).not.toHaveBeenCalled()
  expect(
    await withProjectLinearCredential(
      store.get(),
      'personal',
      read,
      async (key) => key === personalKey
    )
  ).toBe(true)
})

it('migrates project keys, deduplicates space keys, and preserves distinct unassigned keys', async () => {
  values.set('space', 'shared-key')
  values.set('project', 'shared-key')
  values.set('different', 'other-key')
  values.set('orphan', 'orphan-key')
  store.update((state) => {
    withSpaceMcpServers(state, [linearServer('space', 'space')])
    state.spaces.push({ ...structuredClone(state.spaces[0]), id: 'empty', mcpServerIds: [] })
    state.projects = [state.spaces[0].id, 'empty', 'missing'].map((spaceId, i) => ({
      id: `p${i}`,
      spaceId,
      name: 'Project',
      slug: `p${i}`,
      repoPath: '/repo',
      secrets: [],
      overrides: {}
    }))
    for (const [i, ref] of ['project', 'different', 'orphan'].entries())
      withProjectMcpServers(state, [linearServer(`p${i}`, ref)], i)
  })
  await accounts.migrate()
  const state = store.get()
  expect(state.linearAccounts).toHaveLength(3)
  expect(state.mcpServers).toEqual([])
  expect(state.projects.every((project) => project.overrides.mcpOverlay === undefined)).toBe(true)
  expect(state.spaces[0].identity.linearAccountId).toBe(state.linearAccounts[0].id)
  expect(state.spaces[1].identity.linearAccountId).toBe(state.linearAccounts[1].id)
  expect([...values.values()].sort()).toEqual(['orphan-key', 'other-key', 'shared-key'])
})

it('keeps unreadable keys while migrating the rest and reports their count once', async () => {
  const report = vi.fn()
  accounts = new LinearAccounts({
    store,
    read,
    write,
    delete: del,
    report,
    refreshIdentities: vi.fn()
  })
  values.set('good', 'good-key')
  read.mockRejectedValueOnce(new Error('Locked'))
  store.update((state) =>
    withSpaceMcpServers(state, [linearServer('bad', 'bad'), linearServer('good', 'good')])
  )
  await accounts.migrate()
  expect(store.get().mcpServers.map(({ id }) => id)).toEqual(['bad'])
  expect(store.get().spaces[0].mcpServerIds).toEqual(['bad'])
  expect(store.get().linearAccounts).toHaveLength(1)
  expect(report).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('1 saved Linear keys'))
})

it('removes browser sign-in servers and secrets from both spaces and projects', async () => {
  values.set('oauth-space', JSON.stringify({ accessToken: 'old' }))
  values.set('oauth-project', JSON.stringify({ accessToken: 'other' }))
  store.update((state) => {
    withSpaceMcpServers(state, [
      { ...linearServer('oauth-space', 'oauth-space'), name: 'molylab-linear-signin' }
    ])
    state.projects = [
      {
        id: 'p',
        spaceId: state.spaces[0].id,
        name: 'P',
        slug: 'p',
        repoPath: '/repo',
        secrets: [],
        overrides: {}
      }
    ]
    withProjectMcpServers(state, [
      { ...linearServer('oauth-project', 'oauth-project'), name: 'molylab-linear-signin' }
    ])
  })
  await accounts.migrate()
  expect(store.get().mcpServers).toEqual([])
  expect(store.get().spaces[0].mcpServerIds).toEqual([])
  expect(store.get().projects[0].overrides).toEqual({})
  expect(store.get().linearAccounts).toEqual([])
  expect(values.size).toBe(0)
  expect(read).not.toHaveBeenCalled()
})

it('reports post-migration cleanup separately and attempts every deletion', async () => {
  const report = vi.fn()
  accounts = new LinearAccounts({
    store,
    read,
    write,
    delete: del,
    report,
    refreshIdentities: vi.fn()
  })
  values.set('one', 'one-key')
  values.set('two', 'two-key')
  store.update((state) =>
    withSpaceMcpServers(state, [linearServer('one', 'one'), linearServer('two', 'two')])
  )
  del.mockRejectedValueOnce(new Error('Locked'))
  await accounts.migrate()
  expect(del).toHaveBeenCalledTimes(2)
  expect(store.get().linearAccounts).toHaveLength(2)
  expect(report).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining('old Keychain secrets could not be deleted')
  )
  expect(report.mock.calls.flat().join()).not.toContain('Could not finish migrating')
})

it('attempts every rollback deletion even when one deletion and rollback flush fail', async () => {
  values.set('one', 'one-key')
  values.set('two', 'two-key')
  store.update((state) =>
    withSpaceMcpServers(state, [linearServer('one', 'one'), linearServer('two', 'two')])
  )
  const before = store.get()
  const flush = vi.spyOn(store, 'flush').mockRejectedValue(new Error('Disk unavailable'))
  del.mockRejectedValueOnce(new Error('Locked'))
  await expect(accounts.migrate()).rejects.toThrow('Could not save')
  expect(del).toHaveBeenCalledTimes(2)
  expect(store.get()).toEqual(before)
  expect(values.has('one') && values.has('two')).toBe(true)
  flush.mockRestore()
})

it('fetches provisional metadata only when requested later', async () => {
  values.set('legacy', 'legacy-key')
  store.update((state) => withSpaceMcpServers(state, [linearServer('legacy', 'legacy')]))
  await accounts.migrate()
  await accounts.refreshMetadata(store.get().spaces[0].id)
  expect(store.get().linearAccounts[0]).toMatchObject({
    label: 'Workspace',
    email: 'operator@example.test'
  })
})

it('keeps the assigned space account while preserving a different project key', async () => {
  const original = (await accounts.add('original-key')).linearAccounts[0]
  values.set('project-key', 'different-key')
  store.update((state) => {
    state.spaces[0].identity.linearAccountId = original.id
    state.projects = [
      {
        id: 'p',
        spaceId: state.spaces[0].id,
        name: 'P',
        slug: 'p',
        repoPath: '/repo',
        secrets: [],
        overrides: {}
      }
    ]
    withProjectMcpServers(state, [linearServer('legacy', 'project-key')])
  })
  await accounts.migrate()
  expect(store.get().spaces[0].identity.linearAccountId).toBe(original.id)
  expect(store.get().linearAccounts).toHaveLength(2)
  expect([...values.values()].sort()).toEqual(['different-key', 'original-key'])
})

it('keeps a legacy entry when its new secret cannot be written and migrates the next key', async () => {
  const report = vi.fn()
  accounts = new LinearAccounts({
    store,
    read,
    write,
    delete: del,
    report,
    refreshIdentities: vi.fn()
  })
  values.set('one', 'one-key')
  values.set('two', 'two-key')
  store.update((state) =>
    withSpaceMcpServers(state, [linearServer('one', 'one'), linearServer('two', 'two')])
  )
  write.mockRejectedValueOnce(new Error('Locked'))
  await accounts.migrate()
  expect(store.get().mcpServers.map(({ id }) => id)).toEqual(['one'])
  expect(store.get().linearAccounts).toHaveLength(1)
  expect([...values.values()].sort()).toEqual(['one-key', 'two-key'])
  expect(report).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('1 saved Linear keys'))
})
