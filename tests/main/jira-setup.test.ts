import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StateStore } from '../../src/main/store'
import { jiraSetup, setJiraFilter, type JiraSetupDeps } from '../../src/main/jira/setup'
import { t } from '../../src/renderer/src/strings/t'

let dir: string
let d: JiraSetupDeps
let spaceId: string
const site = 'team.atlassian.net'
const issue = (key: string): unknown => ({
  key,
  fields: { summary: key, description: null, status: { name: 'To Do' } }
})
function reply(body: string, status = 200): void {
  d.fetchImpl = vi.fn<typeof fetch>(async () => new Response(body, { status }))
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jira-setup-'))
  const store = new StateStore(join(dir, 'state.json'))
  spaceId = store.get().spaces[0].id
  d = { store, readSecret: vi.fn(async () => 'jira-token') }
  reply(JSON.stringify({ issues: [] }))
})
afterEach(async () => {
  await d.store.flush()
  rmSync(dir, { recursive: true, force: true })
})
function connect(filter: string | null = null): void {
  d.store.update((state) => {
    state.jiraAccounts = [
      {
        id: 'jira',
        label: site,
        site: `https://${site}`,
        email: 'operator@example.test',
        secretRef: 'jira-ref',
        createdAt: '2026-01-01'
      }
    ]
    state.spaces[0].identity.jiraAccountId = 'jira'
    state.spaces[0].jiraFilter = filter
  })
}

it('without a Jira site both steps wait and Jira is not called', async () => {
  expect(await jiraSetup(d, spaceId)).toEqual({
    account: null,
    key: { status: 'pending', message: t('jira.key.none') },
    tickets: { status: 'pending', count: null, message: t('jira.source.waiting') },
    ready: false
  })
  expect(d.fetchImpl).not.toHaveBeenCalled()
})

it("counts what the space's filter finds", async () => {
  connect('project = OPS')
  reply(JSON.stringify({ issues: [issue('OPS-1'), issue('OPS-2')] }))
  expect(await jiraSetup(d, spaceId)).toEqual({
    account: site,
    key: { status: 'passed', message: t('jira.key.accepted', { site }) },
    tickets: { status: 'passed', count: 2, message: t('jira.source.count.many', { count: 2 }) },
    ready: true
  })
  const [, init] = vi.mocked(d.fetchImpl ?? fetch).mock.calls[0]
  expect(JSON.parse(String(init?.body))).toMatchObject({ jql: 'project = OPS' })
})

it("a filter Jira refuses keeps the token accepted and shows Jira's message", async () => {
  connect('project =')
  reply(JSON.stringify({ errorMessages: ['Error in the JQL Query'] }), 400)
  const result = await jiraSetup(d, spaceId)
  expect(result.key.status).toBe('passed')
  expect(result.tickets).toEqual({
    status: 'failed',
    count: null,
    message: t('tickets.jiraRefused', { message: 'Error in the JQL Query' })
  })
})

it('a refusal Jira did not explain does not mark the token accepted', async () => {
  connect()
  reply('<html>', 400)
  const result = await jiraSetup(d, spaceId)
  expect(result.key).toEqual({ status: 'pending', message: t('jira.key.stored', { site }) })
  expect(result.tickets.message).toBe(t('tickets.jiraFailed'))
})

it('a rejected token fails the connection step', async () => {
  connect()
  reply('{}', 401)
  const result = await jiraSetup(d, spaceId)
  expect(result.key).toEqual({ status: 'failed', message: t('tickets.jiraRejected', { site }) })
  expect(result.ready).toBe(false)
})

it('a token missing from the store says so and does not call Jira', async () => {
  connect()
  d.readSecret = vi.fn(async () => null)
  const result = await jiraSetup(d, spaceId)
  expect(result.key).toEqual({ status: 'failed', message: t('jira.key.missing', { site }) })
  expect(d.fetchImpl).not.toHaveBeenCalled()
})

it('saves a trimmed filter, clears an empty one and refuses one over the limit', () => {
  const state = d.store.get()
  setJiraFilter(state, spaceId, '  project = OPS  ')
  expect(state.spaces[0].jiraFilter).toBe('project = OPS')
  setJiraFilter(state, spaceId, ' ')
  expect(state.spaces[0].jiraFilter).toBeNull()
  expect(() => setJiraFilter(state, spaceId, 'x'.repeat(2001))).toThrow(
    t('jira.source.tooLong', { max: 2000 })
  )
})
