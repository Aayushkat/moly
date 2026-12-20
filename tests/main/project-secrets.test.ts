import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StateStore } from '../../src/main/store'
import { parsePayload } from '../../src/main/ipc-payload'
import { setOwnedSecretStore } from '../../src/main/secrets/owned'
import { ProjectSecrets, projectSecretService } from '../../src/main/secrets/project-secrets'
import { t } from '../../src/renderer/src/strings/t'
import { memorySecretStore } from '../fixtures/memory-secret-store'

const VALUE = 'sk_live_do_not_leak'
const service = projectSecretService('p')
let dir: string
let store: StateStore
let memory: ReturnType<typeof memorySecretStore>
let refreshIdentities: () => void
let secrets: ProjectSecrets

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'project-secrets-'))
  store = new StateStore(join(dir, 'state.json'))
  store.update((draft) => {
    draft.projects.push({
      id: 'p',
      spaceId: draft.spaces[0].id,
      name: 'P',
      slug: 'p',
      repoPath: '/p',
      secrets: [],
      overrides: {}
    })
  })
  memory = memorySecretStore(3000)
  setOwnedSecretStore(memory.store)
  refreshIdentities = vi.fn()
  secrets = new ProjectSecrets({ store, refreshIdentities })
})

afterEach(async () => {
  setOwnedSecretStore(null)
  await store.flush()
  rmSync(dir, { recursive: true, force: true })
})

const names = (): unknown => store.get().projects[0].secrets

it('keeps the name in the project and the value only in the store; a new value raises the revision', async () => {
  await secrets.save('p', 'STRIPE_KEY', VALUE)
  expect(names()).toEqual([{ name: 'STRIPE_KEY', revision: 1 }])
  expect(memory.values.get(`${service}|STRIPE_KEY`)).toBe(VALUE)
  await secrets.save('p', 'STRIPE_KEY', 'rotated')
  expect(names()).toEqual([{ name: 'STRIPE_KEY', revision: 2 }])
  expect(refreshIdentities).toHaveBeenCalledTimes(2)
  await store.flush()
  expect(readFileSync(join(dir, 'state.json'), 'utf8')).not.toContain(VALUE)
})

it('refuses a reserved name, a second spelling of a name and a value the store cannot hold', async () => {
  await expect(secrets.save('p', 'Path', VALUE)).rejects.toThrow(
    t('projectSecrets.reservedName', { name: 'Path' })
  )
  await secrets.save('p', 'API_KEY', VALUE)
  await expect(secrets.save('p', 'api_key', VALUE)).rejects.toThrow(
    t('projectSecrets.nameTaken', { name: 'API_KEY' })
  )
  await expect(secrets.save('p', 'BIG', 'x'.repeat(3001))).rejects.toThrow(
    t('errors.keychain.tooLong')
  )
  await expect(secrets.save('p', 'TWO', 'a\nb')).rejects.toThrow(t('projectSecrets.multilineValue'))
  expect(names()).toEqual([{ name: 'API_KEY', revision: 1 }])
  expect([...memory.values.keys()]).toEqual([`${service}|API_KEY`])
})

it('a refused IPC payload names the field, never the value', () => {
  const tooLong = `${VALUE}${'x'.repeat(32_767)}`
  expect(() => parsePayload('saveProjectSecret', ['p', 'KEY', tooLong])).toThrow(
    t('errors.ipc.invalid', { method: 'saveProjectSecret', name: 'value' })
  )
  expect(() => parsePayload('saveProjectSecret', ['p', 'KEY', tooLong])).not.toThrow(VALUE)
})

it('a new name is in the state file before its value is written, and leaves it when the write fails', async () => {
  const file = join(dir, 'state.json')
  memory.store.write = async () => {
    expect(readFileSync(file, 'utf8')).toContain('"KEY"')
    throw new Error('Keychain write failed (exit 1)')
  }
  await expect(secrets.save('p', 'KEY', VALUE)).rejects.toThrow(
    t('projectSecrets.saveFailed', { name: 'KEY', reason: 'Keychain write failed (exit 1)' })
  )
  expect(names()).toEqual([])
  expect(memory.values.size).toBe(0)
  expect(readFileSync(file, 'utf8')).not.toContain('"KEY"')
})

it('a new name whose state cannot be saved writes no value', async () => {
  vi.spyOn(store, 'flush').mockRejectedValueOnce(new Error('disk full'))
  await expect(secrets.save('p', 'KEY', VALUE)).rejects.toThrow('disk full')
  expect(names()).toEqual([])
  expect(memory.values.size).toBe(0)
})

it('a project that drop refuses keeps only the names whose values are still there', async () => {
  await secrets.save('p', 'A', VALUE)
  await expect(
    secrets.forgetProjects(new Set(['p']), () => {
      throw new Error('gained a task')
    })
  ).rejects.toThrow(
    `gained a task\n${t('errors.delete.secretsDeleted', { project: 'P', names: 'A' })}`
  )
  expect(names()).toEqual([])
  expect(store.get().projects.map(({ id }) => id)).toEqual(['p'])
})

it('removes the value and the name; a failed delete keeps both and says so', async () => {
  await secrets.save('p', 'A', VALUE)
  await secrets.save('p', 'B', VALUE)
  memory.failRemove.add('B')
  await expect(secrets.remove('p', 'B')).rejects.toThrow(
    t('projectSecrets.removeFailed', { name: 'B', reason: 'locked' })
  )
  await secrets.remove('p', 'A')
  expect(names()).toEqual([{ name: 'B', revision: 1 }])
  expect([...memory.values.keys()]).toEqual([`${service}|B`])
})

it('reports each name as set, missing or unreadable and never the value', async () => {
  await secrets.save('p', 'SET', VALUE)
  await secrets.save('p', 'GONE', VALUE)
  await secrets.save('p', 'LOCKED', VALUE)
  memory.values.delete(`${service}|GONE`)
  memory.failRead.add('LOCKED')
  const statuses = await secrets.status('p')
  expect(statuses).toEqual([
    { name: 'SET', status: 'set' },
    { name: 'GONE', status: 'missing' },
    { name: 'LOCKED', status: 'unreadable' }
  ])
  expect(JSON.stringify(statuses)).not.toContain(VALUE)
})
