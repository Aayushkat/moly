import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StateStore, parseState } from '../../src/main/store'
import { JiraAccounts } from '../../src/main/jira/accounts'
import { JiraKeyRejected, type JiraClient } from '../../src/main/jira/api'
import { withProjectJiraCredential, type JiraCredential } from '../../src/main/jira/credentials'

const SITE = 'https://team.atlassian.net'
const TOKEN = 'fixture-jira-token'
let dir: string
let store: StateStore
const values = new Map<string, string>()
const read = vi.fn(async (ref: string) => values.get(ref) ?? null)
const write = vi.fn(async (ref: string, _account: string, value: string) => {
  values.set(ref, value)
})
const del = vi.fn(async (ref: string) => {
  values.delete(ref)
})
const calls = vi.fn<(path: string, credential: JiraCredential) => void>()
function accounts(client?: JiraClient): JiraAccounts {
  return new JiraAccounts({
    store,
    write,
    delete: del,
    refreshIdentities: vi.fn(),
    client: (credential) =>
      client ??
      (async (_method, path, _body, schema) => {
        calls(path, credential)
        return schema.parse(
          path === '/myself' ? { accountId: 'abc' } : { baseUrl: SITE, serverTitle: 'Jira' }
        )
      })
  })
}
beforeEach(() => {
  vi.clearAllMocks()
  values.clear()
  dir = mkdtempSync(join(tmpdir(), 'jira-accounts-'))
  store = new StateStore(join(dir, 'state.json'))
})
afterEach(async () => {
  await store.flush()
  rmSync(dir, { recursive: true, force: true })
})

it('checks the site and keeps the token only in Keychain', async () => {
  const state = await accounts().add(` ${SITE}/ `, ' me@example.test ', ` ${TOKEN} `)
  expect(calls.mock.calls.map(([path]) => path)).toEqual(['/myself', '/serverInfo'])
  expect(calls.mock.calls[0][1]).toEqual({ site: SITE, email: 'me@example.test', token: TOKEN })
  expect(state.jiraAccounts).toEqual([
    expect.objectContaining({ label: 'team.atlassian.net', site: SITE, email: 'me@example.test' })
  ])
  expect(JSON.stringify(state)).not.toContain(TOKEN)
  expect(values.get(state.jiraAccounts[0].secretRef)).toBe(TOKEN)
  expect(state.jiraAccounts[0].secretRef).toBe(`molylab:jira:${state.jiraAccounts[0].id}`)
})

it('refuses a non-Jira address or a bad email before calling Jira', async () => {
  await expect(accounts().add('https://example.com', 'me@example.test', TOKEN)).rejects.toThrow(
    'Jira Cloud site'
  )
  await expect(accounts().add(SITE, 'not-an-email', TOKEN)).rejects.toThrow('email')
  await expect(accounts().add(SITE, 'me:x@example.test', TOKEN)).rejects.toThrow('email')
  expect(calls).not.toHaveBeenCalled()
  expect(store.get().jiraAccounts).toEqual([])
})

it('does not save rejected credentials', async () => {
  const rejecting: JiraClient = async () => {
    throw new JiraKeyRejected()
  }
  await expect(accounts(rejecting).add(SITE, 'me@example.test', TOKEN)).rejects.toThrow('rejected')
  expect(write).not.toHaveBeenCalled()
  expect(store.get().jiraAccounts).toEqual([])
})

it('rolls back a failed save and deletes the staged token', async () => {
  const flush = vi.spyOn(store, 'flush').mockRejectedValueOnce(new Error('Disk unavailable'))
  await expect(accounts().add(SITE, 'me@example.test', TOKEN)).rejects.toThrow(
    'Could not save the Jira site'
  )
  expect(store.get().jiraAccounts).toEqual([])
  expect(values.size).toBe(0)
  flush.mockRestore()
})

it('gives the token only to its space and clears every space and the token on removal', async () => {
  const jira = accounts()
  const account = (await jira.add(SITE, 'me@example.test', TOKEN)).jiraAccounts[0]
  store.update((draft) => {
    draft.spaces[0].identity.jiraAccountId = account.id
    draft.spaces.push({
      ...structuredClone(draft.spaces[0]),
      id: 'other',
      identity: { ...draft.spaces[0].identity, jiraAccountId: null }
    })
    draft.projects = draft.spaces.map((space) => ({
      id: `project-${space.id}`,
      spaceId: space.id,
      name: space.name,
      slug: space.slug,
      repoPath: '/repo',
      secrets: [],
      overrides: {}
    }))
  })
  const run = vi.fn(async (credential: JiraCredential) => credential.token)
  await expect(
    withProjectJiraCredential(store.get(), `project-${store.get().spaces[0].id}`, run, read)
  ).resolves.toBe(TOKEN)
  await expect(withProjectJiraCredential(store.get(), 'project-other', run, read)).rejects.toThrow(
    'not connected'
  )
  store.update((draft) => {
    draft.spaces[1].identity.jiraAccountId = account.id
  })
  await jira.remove(account.id)
  expect(store.get().jiraAccounts).toEqual([])
  expect(store.get().spaces.every((space) => space.identity.jiraAccountId === null)).toBe(true)
  expect(values.size).toBe(0)
})

it('loads states saved before Jira and rejects malformed Jira fields', () => {
  const state = store.get()
  const legacy = structuredClone(state)
  Reflect.deleteProperty(legacy, 'jiraAccounts')
  Reflect.deleteProperty(legacy.spaces[0].identity, 'jiraAccountId')
  const parsed = parseState(JSON.stringify(legacy))
  expect(parsed?.jiraAccounts).toEqual([])
  expect(parsed?.spaces[0].identity.jiraAccountId).toBeNull()
  expect(parseState(JSON.stringify({ ...state, jiraAccounts: [{ id: 'bad' }] }))).toBeNull()
  state.spaces[0].identity = {
    ...state.spaces[0].identity,
    jiraAccountId: 42
  } as unknown as (typeof state.spaces)[0]['identity']
  expect(parseState(JSON.stringify(state))).toBeNull()
})
