import { spawnProcess } from '../process/spawn'
import { t } from '../../renderer/src/strings/t'
import type { SecretStore } from './owned'

export interface SecurityResult {
  code: number
  stdout: string
  stderr: string
}

export type SecurityRunner = (
  args: string[],
  input?: string,
  signal?: AbortSignal
) => Promise<SecurityResult>

const SECURITY_BIN = '/usr/bin/security'
const ENCODED_PREFIX = 'molylab-b64:'
const ITEM_NOT_FOUND = 44
const TIMEOUT_MS = 3000
// `security -i` reads stdin in 4096-byte lines (newline included); the rest of a longer line
// runs as a second command.
const MAX_COMMAND_LINE_BYTES = 4096
// Names are double-quoted inside the `security -i` command line, which also ends at a NUL.
const UNSAFE_NAME = /[\0\r\n"\\]/

const runSecurityBinary: SecurityRunner = (args, input, signal) =>
  new Promise((resolve, reject) => {
    const child = spawnProcess(SECURITY_BIN, args, { stdio: 'pipe', timeout: TIMEOUT_MS, signal })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.stdin.on('error', reject)
    child.on('error', reject)
    // The timeout kills with a signal, so close reports no exit code.
    child.on('close', (code) =>
      code === null
        ? reject(new Error(t('errors.keychain.timeout')))
        : resolve({ code, stdout, stderr })
    )
    child.stdin.end(input)
  })

let runSecurity: SecurityRunner = runSecurityBinary

export function setSecurityRunner(run: SecurityRunner | null): void {
  runSecurity = run ?? runSecurityBinary
}

function assertSafeNames(service: string, account: string): void {
  if (UNSAFE_NAME.test(service) || UNSAFE_NAME.test(account)) {
    throw new Error(t('errors.keychain.unsafeName'))
  }
}

function commandFailed(result: SecurityResult): Error {
  const detail = result.stderr.trim()
  return new Error(
    detail
      ? t('errors.keychain.commandFailedWithDetail', { code: result.code, detail })
      : t('errors.keychain.commandFailed', { code: result.code })
  )
}

/** A login Keychain item as stored, with no owner check: for items other programs keep. */
export async function readKeychainItem(
  service: string,
  account: string,
  signal?: AbortSignal
): Promise<string | null> {
  assertSafeNames(service, account)
  const result = await runSecurity(
    ['find-generic-password', '-s', service, '-a', account, '-w'],
    undefined,
    signal
  )
  if (result.code === ITEM_NOT_FOUND) return null
  if (result.code !== 0) throw commandFailed(result)
  return result.stdout.replace(/\n$/, '')
}

/** Deletes a login Keychain item with no owner check; a missing item counts as deleted. */
export async function deleteKeychainItem(service: string, account: string): Promise<void> {
  assertSafeNames(service, account)
  const result = await runSecurity(['delete-generic-password', '-s', service, '-a', account])
  if (result.code !== 0 && result.code !== ITEM_NOT_FOUND) throw commandFailed(result)
}

function secretCommand(service: string, account: string, value: string): string {
  const encoded = ENCODED_PREFIX + Buffer.from(value, 'utf8').toString('base64')
  return `add-generic-password -U -s "${service}" -a "${account}" -w ${encoded}\n`
}

function fitsKeychain(service: string, account: string, value: string): boolean {
  return Buffer.byteLength(secretCommand(service, account, value), 'utf8') <= MAX_COMMAND_LINE_BYTES
}

async function readEncoded(service: string, account: string): Promise<string | null> {
  const stored = await readKeychainItem(service, account)
  if (stored === null || !stored.startsWith(ENCODED_PREFIX)) return stored
  return Buffer.from(stored.slice(ENCODED_PREFIX.length), 'base64').toString('utf8')
}

/** Moly's own secrets in the login Keychain, each value base64-wrapped so any text survives the command line. */
export function macKeychainStore(): SecretStore {
  return {
    read: readEncoded,
    async write(service, account, value) {
      assertSafeNames(service, account)
      if (!fitsKeychain(service, account, value)) throw new Error(t('errors.keychain.tooLong'))
      const result = await runSecurity(['-i'], secretCommand(service, account, value))
      // stderr stays out of the error: it may echo the command line, which carries the secret.
      if (result.code !== 0)
        throw new Error(t('errors.keychain.writeFailed', { code: result.code }))
      if ((await readEncoded(service, account)) !== value) {
        throw new Error(t('errors.keychain.notVerified'))
      }
    },
    remove: deleteKeychainItem,
    refusal: (service, account, value) =>
      fitsKeychain(service, account, value) ? null : 'errors.keychain.tooLong'
  }
}
