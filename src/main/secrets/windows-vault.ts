import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { isRecord } from '../../shared/record'
import { writeAtomically } from '../atomic-write'
import { renameHeld } from '../busy-file'
import { unlessCode } from '../errno'
import type { SecretStore } from './owned'

/** Encryption bound to the signed-in Windows user (DPAPI through Electron's safeStorage). */
export interface SecretCrypto {
  available(): boolean
  seal(text: string): Buffer
  open(sealed: Buffer): string
}

type Vault = Record<string, string>

const entryKey = (service: string, account: string): string => JSON.stringify([service, account])

function parsedVault(text: string): Vault | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  const entries = Object.entries(parsed)
  return entries.every((entry): entry is [string, string] => typeof entry[1] === 'string')
    ? Object.fromEntries(entries)
    : null
}

/**
 * Moly's own secrets in one JSON file, each value sealed on its own and stored as base64. Every
 * operation runs in one queue, so a read sees every earlier write and concurrent saves never lose
 * each other. A value is never written unsealed.
 */
export function windowsVaultStore(o: {
  file: string
  crypto: SecretCrypto
  write?: typeof writeAtomically
}): SecretStore {
  const { file, crypto } = o
  const save = o.write ?? writeAtomically
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work)
    queue = run.catch(() => undefined)
    return run
  }

  // A damaged file is set aside rather than overwritten, so the next operation starts from an empty vault.
  const load = async (): Promise<Vault> => {
    const text = await unlessCode('ENOENT', null, readFile(file, 'utf8'))
    if (text === null) return {}
    const vault = parsedVault(text)
    if (vault) return vault
    const damaged = `${file}.damaged`
    await renameHeld(file, damaged)
    throw new Error(t('errors.secrets.vaultDamaged', { name: basename(damaged) }))
  }

  const opensTo = (sealed: Buffer, value: string): boolean => {
    try {
      return crypto.open(sealed) === value
    } catch {
      return false
    }
  }

  return {
    read: (service, account) =>
      serial(async () => {
        const sealed = (await load())[entryKey(service, account)]
        if (sealed === undefined) return null
        if (!crypto.available()) throw new Error(t('errors.secrets.decryptionUnavailable'))
        try {
          return crypto.open(Buffer.from(sealed, 'base64'))
        } catch {
          throw new Error(t('errors.secrets.undecryptable'))
        }
      }),
    write: (service, account, value) =>
      serial(async () => {
        if (!crypto.available()) throw new Error(t('errors.secrets.encryptionUnavailable'))
        const sealed = crypto.seal(value)
        if (!opensTo(sealed, value)) throw new Error(t('errors.secrets.notVerified'))
        const vault = await load()
        vault[entryKey(service, account)] = sealed.toString('base64')
        await save(file, JSON.stringify(vault))
      }),
    remove: (service, account) =>
      serial(async () => {
        const vault = await load()
        const key = entryKey(service, account)
        if (!Object.hasOwn(vault, key)) return
        delete vault[key]
        await save(file, JSON.stringify(vault))
      }),
    refusal: () => (crypto.available() ? null : 'errors.secrets.encryptionUnavailable')
  }
}
