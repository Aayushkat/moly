import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StateStore } from '../../src/main/store'
import { linearSetup, type LinearSetupDeps } from '../../src/main/linear/setup'
import { LinearKeyRejected } from '../../src/main/linear/api'
import type { Ticket } from '../../src/shared/types'
import { t } from '../../src/renderer/src/strings/t'
import { assignLinear } from '../fixtures/linear-server'
let dir: string
let d: LinearSetupDeps
let spaceId: string
const list = vi.fn<NonNullable<LinearSetupDeps['listLinearTickets']>>()
const secrets = {
  read: vi.fn(async (ref: string) => (ref === 'fixture-ref' ? 'Bearer key-1' : null))
}
const server = { name: 'linear' }
beforeEach(() => {
  vi.clearAllMocks()
  dir = mkdtempSync(join(tmpdir(), 'linear-setup-'))
  const store = new StateStore(join(dir, 'state.json'))
  spaceId = store.get().spaces[0].id
  d = { store, readSecret: secrets.read, listLinearTickets: list }
  list.mockReset().mockResolvedValue([])
})
afterEach(async () => {
  await d.store.flush()
  rmSync(dir, { recursive: true, force: true })
})
function configured(ref = 'fixture-ref'): void {
  d.store.update((state) => assignLinear(state, ref))
}
it('no space server leaves both steps pending and makes no external reads', async () => {
  const result = await linearSetup(d, spaceId)
  expect(result).toEqual({
    account: null,
    key: { status: 'pending', message: t('linear.key.none') },
    tickets: { status: 'pending', count: null, message: t('linear.source.waiting') },
    ready: false
  })
  expect(list).not.toHaveBeenCalled()
})
it('a custom header name passes step 1, and the Linear call runs', async () => {
  configured()
  const result = await linearSetup(d, spaceId)
  expect(result.key.status).toBe('passed')
  expect(list).toHaveBeenCalledExactlyOnceWith('key-1')
})
it.each(['missing-ref'])(
  'missing stored key waits without calling Linear (%s)',
  async (headerSecretRef) => {
    configured(headerSecretRef)
    expect((await linearSetup(d, spaceId)).key).toEqual({
      status: 'pending',
      message: t('linear.key.missing', { server: server.name })
    })
    expect(list).not.toHaveBeenCalled()
  }
)
it('a rejected key fails key validation and leaves tickets waiting', async () => {
  configured()
  list.mockRejectedValue(new LinearKeyRejected('key-1'))
  const result = await linearSetup(d, spaceId)
  expect(result.key).toEqual({
    status: 'failed',
    message: t('tickets.rejected', { server: server.name })
  })
  expect(result.tickets.status).toBe('pending')
  expect(result.ready).toBe(false)
})
it.each([0, 1, 12, 50])('success returns the count for %i tickets', async (count) => {
  configured()
  list.mockResolvedValue(
    Array.from({ length: count }, (): Ticket => ({
      provider: 'linear',
      id: 'A-1',
      title: 'private title',
      body: 'private body',
      url: 'https://linear.app/w/issue/A-1',
      state: 'Todo'
    }))
  )
  const result = await linearSetup(d, spaceId)
  expect(result.key).toEqual({
    status: 'passed',
    message: t('linear.key.accepted', { server: server.name })
  })
  expect(result.tickets).toMatchObject({ status: 'passed', count })
  expect(result.ready).toBe(true)
  expect(list).toHaveBeenCalledExactlyOnceWith('key-1')
  expect(JSON.stringify(result)).not.toMatch(/key-1|private/)
})
it.each(['network', 'keychain'])(
  '%s failure returns safe pending key and failed tickets',
  async (source) => {
    configured()
    if (source === 'network') list.mockRejectedValue(new Error('key-1'))
    else secrets.read.mockRejectedValueOnce(new Error('key-1'))
    const result = await linearSetup(d, spaceId)
    expect(result.key).toEqual({
      status: 'pending',
      message: t('linear.key.stored', { server: server.name })
    })
    expect(result.tickets).toEqual({
      status: 'failed',
      count: null,
      message: t('tickets.linearFailed')
    })
    expect(result.ready).toBe(false)
  }
)
