import type { SecretStore } from '../../src/main/secrets/owned'

/** An in-memory secret store keyed `service|account`; names in failRemove/failRead fail with "locked". */
export function memorySecretStore(maxBytes = Infinity): {
  store: SecretStore
  values: Map<string, string>
  failRemove: Set<string>
  failRead: Set<string>
} {
  const values = new Map<string, string>()
  const failRemove = new Set<string>()
  const failRead = new Set<string>()
  const key = (service: string, account: string): string => `${service}|${account}`
  return {
    values,
    failRemove,
    failRead,
    store: {
      read: async (service, account) => {
        if (failRead.has(account)) throw new Error('locked')
        return values.get(key(service, account)) ?? null
      },
      write: async (service, account, value) => {
        values.set(key(service, account), value)
      },
      remove: async (service, account) => {
        if (failRemove.has(account)) throw new Error('locked')
        values.delete(key(service, account))
      },
      refusal: (_service, _account, value) =>
        Buffer.byteLength(value) > maxBytes ? 'errors.keychain.tooLong' : null
    }
  }
}
