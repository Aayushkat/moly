import { t } from '../../renderer/src/strings/t'

const OWNED_PREFIX = 'molylab:'

export type SecretRefusal = 'errors.keychain.tooLong' | 'errors.secrets.encryptionUnavailable'

export interface SecretStore {
  read(service: string, account: string): Promise<string | null>
  write(service: string, account: string, value: string): Promise<void>
  remove(service: string, account: string): Promise<void>
  /** Why a write of this value would be refused now, without trying it. */
  refusal(service: string, account: string, value: string): SecretRefusal | null
}

// Set once after the app is ready; until then every call fails instead of falling back to a system store.
let store: SecretStore | null = null

export function setOwnedSecretStore(next: SecretStore | null): void {
  store = next
}

function ownedStore(service: string): SecretStore {
  if (!service.startsWith(OWNED_PREFIX)) throw new Error(t('errors.keychain.notOwned'))
  if (!store) throw new Error(t('errors.secrets.notReady'))
  return store
}

export async function readSecret(service: string, account: string): Promise<string | null> {
  return ownedStore(service).read(service, account)
}

export async function writeSecret(service: string, account: string, value: string): Promise<void> {
  return ownedStore(service).write(service, account, value)
}

export async function deleteSecret(service: string, account: string): Promise<void> {
  return ownedStore(service).remove(service, account)
}

export function secretRefusal(
  service: string,
  account: string,
  value: string
): SecretRefusal | null {
  return ownedStore(service).refusal(service, account, value)
}
