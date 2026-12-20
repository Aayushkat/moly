import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StateStore } from '../../src/main/store'
import { parsePayload } from '../../src/main/ipc-payload'
import { MolylabMcp, type MolylabContext } from '../../src/main/comms/molylab-mcp'
import { setOwnedSecretStore } from '../../src/main/secrets/owned'
import { ProjectSecrets, projectSecretService } from '../../src/main/secrets/project-secrets'
import {
  SECRET_REQUEST_TTL_MS,
  SecretRequests,
  secretRequestSchema
} from '../../src/main/secrets/secret-requests'
import { en } from '../../src/renderer/src/strings/en'
import { t } from '../../src/renderer/src/strings/t'
import type { MolyEvent, SecretRequest } from '../../src/shared/types'
import { memorySecretStore } from '../fixtures/memory-secret-store'
import { sessionOf, taskOf } from '../fixtures/session'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))

const VALUE = 'sk_live_do_not_leak'
const service = projectSecretService('p')
const ctx = (callerSessionId = 'a'): MolylabContext => ({
  callerSessionId,
  spaceId: 'space',
  linear: false,
  jira: false
})
let dir: string
let store: StateStore
let memory: ReturnType<typeof memorySecretStore>
let refreshIdentities: () => void
let requests: SecretRequests
const events: MolyEvent[] = []
const deliver = vi.fn<(id: string, text: string) => Promise<void>>(async () => {})
const results: unknown[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'secret-requests-'))
  store = new StateStore(join(dir, 'state.json'))
  store.update((draft) => {
    draft.spaces[0].id = 'space'
    draft.projects.push({
      id: 'p',
      spaceId: 'space',
      name: 'P',
      slug: 'p',
      repoPath: '/p',
      secrets: [],
      overrides: {}
    })
    draft.tasks = [taskOf('task', { projectId: 'p' })]
    draft.sessions = [
      sessionOf('a', { taskId: 'task', status: 'running' }),
      sessionOf('b', { taskId: 'task', status: 'running' })
    ]
  })
  memory = memorySecretStore(3000)
  setOwnedSecretStore(memory.store)
  refreshIdentities = vi.fn()
  events.length = 0
  results.length = 0
  deliver.mockClear()
  requests = new SecretRequests({
    state: () => store.get(),
    secrets: new ProjectSecrets({ store, refreshIdentities }),
    emit: (event) => events.push(event),
    deliver
  })
})

afterEach(async () => {
  requests.dispose()
  await requests.drain()
  vi.useRealTimers()
  setOwnedSecretStore(null)
  await store.flush()
  rmSync(dir, { recursive: true, force: true })
})

function ask(names: string[], session = 'a'): Promise<unknown> {
  return requests
    .request(ctx(session), { names, purpose: 'Call the payments API' })
    .then((result) => {
      results.push(result)
      return result
    })
}

function waiting(session = 'a'): SecretRequest {
  const request = requests.pending().find(({ sessionId }) => sessionId === session)
  if (!request) throw new Error(`no request from ${session}`)
  return request
}

// Everything that leaves the service: tool results, events, late messages and the author's answers.
function everythingSaid(answers: unknown[] = []): string {
  return JSON.stringify([results, events, deliver.mock.calls, answers])
}

it('saves what the author typed and answers with names and statuses only', async () => {
  const result = ask(['STRIPE_KEY', 'OTHER_KEY'])
  const request = waiting()
  expect(request).toEqual({
    id: request.id,
    sessionId: 'a',
    projectId: 'p',
    names: ['STRIPE_KEY', 'OTHER_KEY'],
    purpose: 'Call the payments API'
  })
  const answers = await requests.resolve(request.id, { STRIPE_KEY: VALUE })
  expect(await result).toEqual({
    secrets: [
      { name: 'STRIPE_KEY', status: 'saved' },
      { name: 'OTHER_KEY', status: 'declined' }
    ],
    message: en.projectSecrets.request.restart
  })
  expect(answers).toEqual([
    { name: 'STRIPE_KEY', status: 'saved' },
    { name: 'OTHER_KEY', status: 'declined' }
  ])
  expect(memory.values.get(`${service}|STRIPE_KEY`)).toBe(VALUE)
  expect(refreshIdentities).toHaveBeenCalledTimes(1)
  expect(requests.pending()).toEqual([])
  expect(events.at(-1)).toEqual({ type: 'secret-requests', requests: [] })
  expect(everythingSaid(answers)).not.toContain(VALUE)
})

it('refuses reserved, malformed, repeated and too many names before asking the author', async () => {
  await expect(ask(['PATH'])).rejects.toThrow(
    en.projectSecrets.reservedName.replace('{name}', 'PATH')
  )
  await expect(ask(['MOLY_TOKEN'])).rejects.toThrow('MOLY_TOKEN')
  await expect(ask(['1KEY'])).rejects.toThrow(en.projectSecrets.badName)
  await expect(ask(['KEY', 'key'])).rejects.toThrow(
    en.projectSecrets.request.duplicate.replace('{name}', 'key')
  )
  const tooMany = Array.from({ length: 11 }, (_, index) => `KEY_${index}`)
  expect(secretRequestSchema.safeParse({ names: tooMany, purpose: 'x' }).success).toBe(false)
  expect(secretRequestSchema.safeParse({ names: [], purpose: 'x' }).success).toBe(false)
  expect(secretRequestSchema.safeParse({ names: ['KEY'], purpose: '  ' }).success).toBe(false)
  expect(secretRequestSchema.safeParse({ names: ['KEY'], purpose: 'x'.repeat(301) }).success).toBe(
    false
  )
  expect(events).toEqual([])
})

it('keeps the request waiting when a value is multi-line or too big, naming the secret and never the value', async () => {
  const result = ask(['STRIPE_KEY'])
  const { id } = waiting()
  for (const value of [`${VALUE}\nsecond`, `${VALUE}\0`, `${VALUE}${'x'.repeat(3000)}`]) {
    const refused = requests.resolve(id, { STRIPE_KEY: value })
    await expect(refused).rejects.toThrow('STRIPE_KEY')
    await expect(refused).rejects.not.toThrow(VALUE)
  }
  await expect(requests.resolve(id, { OTHER: VALUE })).rejects.toThrow(
    t('projectSecrets.notAsked', { name: 'OTHER' })
  )
  expect(memory.values.size).toBe(0)
  expect(waiting().id).toBe(id)
  await requests.resolve(id, null)
  expect(await result).toEqual({
    secrets: [{ name: 'STRIPE_KEY', status: 'declined' }],
    message: en.projectSecrets.request.noneSaved
  })
  expect(everythingSaid()).not.toContain(VALUE)
})

it('reports a failed save to the agent by status and to the author by reason', async () => {
  vi.spyOn(memory.store, 'write').mockRejectedValueOnce(new Error('locked'))
  const result = ask(['STRIPE_KEY'])
  const answers = await requests.resolve(waiting().id, { STRIPE_KEY: VALUE })
  expect(await result).toEqual({
    secrets: [{ name: 'STRIPE_KEY', status: 'failed' }],
    message: en.projectSecrets.request.noneSaved
  })
  expect(answers).toEqual([
    {
      name: 'STRIPE_KEY',
      status: 'failed',
      message: t('projectSecrets.saveFailed', { name: 'STRIPE_KEY', reason: 'locked' })
    }
  ])
  expect(everythingSaid(answers)).not.toContain(VALUE)
})

it('answers a codex session with waiting after 50 seconds and delivers the late answer as a message', async () => {
  vi.useFakeTimers()
  store.update((draft) => {
    draft.sessions[0].agent = 'codex'
  })
  const result = ask(['STRIPE_KEY'])
  const { id } = waiting()
  await vi.advanceTimersByTimeAsync(50_000)
  expect(await result).toEqual({ status: 'waiting', message: en.projectSecrets.request.waiting })
  expect(waiting().id).toBe(id)
  await requests.resolve(id, { STRIPE_KEY: VALUE })
  expect(deliver).toHaveBeenCalledWith(
    'a',
    `Secret request answered: STRIPE_KEY saved. ${en.projectSecrets.request.restart}`
  )
  expect(vi.getTimerCount()).toBe(0)
  expect(everythingSaid()).not.toContain(VALUE)
})

it('allows one waiting request per session and declines it when the session is revoked or it expires', async () => {
  vi.useFakeTimers()
  const first = ask(['STRIPE_KEY'])
  await expect(ask(['OTHER_KEY'])).rejects.toThrow(en.projectSecrets.request.pending)
  const { id } = waiting()
  requests.cancelSession('a')
  expect(requests.pending()).toEqual([])
  expect(await first).toMatchObject({ secrets: [{ name: 'STRIPE_KEY', status: 'declined' }] })
  await expect(requests.resolve(id, { STRIPE_KEY: VALUE })).rejects.toThrow(
    t('projectSecrets.requestMissing')
  )
  const second = ask(['STRIPE_KEY'])
  await vi.advanceTimersByTimeAsync(SECRET_REQUEST_TTL_MS)
  expect(await second).toMatchObject({ secrets: [{ name: 'STRIPE_KEY', status: 'declined' }] })
  expect(vi.getTimerCount()).toBe(0)
  expect(memory.values.size).toBe(0)
})

it('lets the last of two sessions asking for one name win and refreshes both', async () => {
  const first = ask(['STRIPE_KEY'], 'a')
  const second = ask(['STRIPE_KEY'], 'b')
  await requests.resolve(waiting('a').id, { STRIPE_KEY: 'first' })
  await requests.resolve(waiting('b').id, { STRIPE_KEY: 'second' })
  await Promise.all([first, second])
  expect(memory.values.get(`${service}|STRIPE_KEY`)).toBe('second')
  expect(store.get().projects[0].secrets).toEqual([{ name: 'STRIPE_KEY', revision: 2 }])
  expect(refreshIdentities).toHaveBeenCalledTimes(2)
})

it('refuses a request after shutdown and names a bad IPC value by its secret', async () => {
  requests.dispose()
  await expect(ask(['STRIPE_KEY'])).rejects.toThrow(en.projectSecrets.request.unavailable)
  const tooLong = `${VALUE}${'x'.repeat(32_767)}`
  const parse = (): unknown => parsePayload('resolveSecretRequest', ['id', { KEY: tooLong }])
  expect(parse).toThrow(
    t('errors.ipc.invalid', { method: 'resolveSecretRequest', name: 'values.KEY' })
  )
  expect(parse).not.toThrow(VALUE)
})

it('declines on revoke alongside every other revoke listener', async () => {
  const mcp = new MolylabMcp({
    server: { route: vi.fn(), port: 1234 },
    store: { get: () => store.get() },
    sessions: { transcriptSnapshot: () => [] }
  })
  const other = vi.fn()
  mcp.onRevoke(other)
  mcp.onRevoke((id) => requests.cancelSession(id))
  mcp.issueToken('a')
  const result = ask(['STRIPE_KEY'])
  mcp.revoke('a')
  expect(other).toHaveBeenCalledWith('a')
  expect(await result).toMatchObject({ secrets: [{ name: 'STRIPE_KEY', status: 'declined' }] })
})

it('declines a request once its session is archived', async () => {
  const result = ask(['STRIPE_KEY'])
  requests.reconcile()
  expect(waiting()).toBeDefined()
  store.update((draft) => {
    draft.sessions[0].archivedAt = new Date().toISOString()
  })
  requests.reconcile()
  expect(requests.pending()).toEqual([])
  expect(await result).toMatchObject({ secrets: [{ name: 'STRIPE_KEY', status: 'declined' }] })
})

it('still saves and reports values the author sent when the session is cancelled mid-save', async () => {
  const write = Promise.withResolvers<void>()
  const realWrite = memory.store.write
  vi.spyOn(memory.store, 'write').mockImplementationOnce(async (...args) => {
    await write.promise
    return realWrite(...args)
  })
  const result = ask(['STRIPE_KEY'])
  const answered = requests.resolve(waiting().id, { STRIPE_KEY: VALUE })
  requests.cancelSession('a')
  write.resolve()
  expect(await answered).toEqual([{ name: 'STRIPE_KEY', status: 'saved' }])
  expect(await result).toMatchObject({ secrets: [{ name: 'STRIPE_KEY', status: 'saved' }] })
  expect(memory.values.get(`${service}|STRIPE_KEY`)).toBe(VALUE)
})
