import { afterEach, expect, it, vi } from 'vitest'
import {
  deleteSecret,
  readSecret,
  secretRefusal,
  setOwnedSecretStore,
  writeSecret,
  type SecretStore
} from '../../src/main/secrets/owned'
import { t } from '../../src/renderer/src/strings/t'

afterEach(() => setOwnedSecretStore(null))

function fakeStore(): SecretStore {
  return {
    read: vi.fn(async () => null),
    write: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    refusal: vi.fn(() => null)
  }
}

it('refuses a service outside molylab: in all four functions without reaching the store', async () => {
  const store = fakeStore()
  setOwnedSecretStore(store)
  const notOwned = t('errors.keychain.notOwned')

  await expect(readSecret('other:svc', 'a')).rejects.toThrow(notOwned)
  await expect(writeSecret('other:svc', 'a', 'v')).rejects.toThrow(notOwned)
  await expect(deleteSecret('other:svc', 'a')).rejects.toThrow(notOwned)
  expect(() => secretRefusal('other:svc', 'a', 'v')).toThrow(notOwned)
  expect(store.read).not.toHaveBeenCalled()
  expect(store.write).not.toHaveBeenCalled()
  expect(store.remove).not.toHaveBeenCalled()
  expect(store.refusal).not.toHaveBeenCalled()
})

it('fails with notReady before a store is set, never falling back to a system store', async () => {
  const notReady = t('errors.secrets.notReady')
  await expect(readSecret('molylab:x', 'a')).rejects.toThrow(notReady)
  await expect(writeSecret('molylab:x', 'a', 'v')).rejects.toThrow(notReady)
  await expect(deleteSecret('molylab:x', 'a')).rejects.toThrow(notReady)
  expect(() => secretRefusal('molylab:x', 'a', 'v')).toThrow(notReady)
})

it('passes owned calls to the store', async () => {
  const store = fakeStore()
  vi.mocked(store.read).mockResolvedValue('v')
  vi.mocked(store.refusal).mockReturnValue('errors.secrets.encryptionUnavailable')
  setOwnedSecretStore(store)

  expect(await readSecret('molylab:x', 'a')).toBe('v')
  await writeSecret('molylab:x', 'a', 'v2')
  await deleteSecret('molylab:x', 'a')
  expect(secretRefusal('molylab:x', 'a', 'v3')).toBe('errors.secrets.encryptionUnavailable')
  expect(store.write).toHaveBeenCalledWith('molylab:x', 'a', 'v2')
  expect(store.remove).toHaveBeenCalledWith('molylab:x', 'a')
})
