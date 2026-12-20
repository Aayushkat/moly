import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeAtomically } from './atomic-write'
import { unlessCode } from './errno'
import type { SecretStore } from './secrets/owned'
import { testHidden } from './presence'
import { isRecord } from '../shared/record'

type Secrets = Record<string, string>

// Under the test harness secrets live in a file in user data, so tests never reach the login Keychain.
export function testSecretStore(env: NodeJS.ProcessEnv, userData: string): SecretStore | null {
  if (!testHidden(env)) return null
  const file = join(userData, 'test-secrets.json')
  const key = (service: string, account: string): string => JSON.stringify([service, account])
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work)
    queue = run.catch(() => undefined)
    return run
  }
  const load = async (): Promise<Secrets> => {
    const parsed: unknown = JSON.parse(await unlessCode('ENOENT', '{}', readFile(file, 'utf8')))
    if (!isRecord(parsed)) return {}
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string'
      )
    )
  }
  const update = (change: (secrets: Secrets) => void): Promise<void> =>
    serial(async () => {
      const secrets = await load()
      change(secrets)
      await writeAtomically(file, JSON.stringify(secrets))
    })
  return {
    read: (service, account) => serial(async () => (await load())[key(service, account)] ?? null),
    write: (service, account, value) =>
      update((secrets) => {
        secrets[key(service, account)] = value
      }),
    remove: (service, account) =>
      update((secrets) => {
        delete secrets[key(service, account)]
      }),
    refusal: () => null
  }
}
