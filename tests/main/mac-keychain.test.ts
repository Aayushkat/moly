import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { userInfo } from 'node:os'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  deleteKeychainItem,
  macKeychainStore,
  readKeychainItem,
  setSecurityRunner,
  type SecurityResult
} from '../../src/main/secrets/mac-keychain'
import {
  claudeKeychainService,
  keychainClaudeCredentials
} from '../../src/main/secrets/claude-credentials'
import {
  deleteSecret,
  readSecret,
  setOwnedSecretStore,
  writeSecret
} from '../../src/main/secrets/owned'
import { t } from '../../src/renderer/src/strings/t'

type Call = { args: string[]; input?: string }

const SERVICE = 'molylab:mcp:s1:linear'
const ACCOUNT = 'header'

function recordCalls(reply: (args: string[]) => SecurityResult): Call[] {
  const calls: Call[] = []
  setSecurityRunner(async (args, input) => {
    calls.push({ args, input })
    return reply(args)
  })
  return calls
}

const ok = (stdout = ''): SecurityResult => ({ code: 0, stdout, stderr: '' })
const notFound: SecurityResult = {
  code: 44,
  stdout: '',
  stderr: 'The specified item could not be found'
}
const encoded = (value: string): string =>
  `molylab-b64:${Buffer.from(value, 'utf8').toString('base64')}`

const fitsKeychain = (value: string): boolean =>
  macKeychainStore().refusal(SERVICE, ACCOUNT, value) === null
const claudeItems = keychainClaudeCredentials({
  read: readKeychainItem,
  remove: deleteKeychainItem
})

beforeEach(() => setOwnedSecretStore(macKeychainStore()))
afterEach(() => {
  setOwnedSecretStore(null)
  setSecurityRunner(null)
})

describe('keychain', () => {
  it('writeSecret sends the value only on stdin, base64-encoded', async () => {
    const value = 'tok "1"'
    const calls = recordCalls((args) => (args[0] === '-i' ? ok() : ok(`${encoded(value)}\n`)))

    await writeSecret(SERVICE, ACCOUNT, value)

    expect(calls[0]).toEqual({
      args: ['-i'],
      input: `add-generic-password -U -s "${SERVICE}" -a "${ACCOUNT}" -w ${encoded(value)}\n`
    })
    expect(calls[1]?.args).toEqual(['find-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w'])
    for (const call of calls) {
      expect(call.args.join(' ')).not.toContain(value)
      expect(call.input ?? '').not.toContain(value)
    }
  })

  it('readSecret decodes molylab-b64 values and returns null on exit 44', async () => {
    recordCalls(() => ok(`${encoded('tok-1 ü')}\n`))
    expect(await readSecret(SERVICE, ACCOUNT)).toBe('tok-1 ü')

    recordCalls(() => notFound)
    expect(await readSecret(SERVICE, ACCOUNT)).toBeNull()
  })

  it('deleteSecret treats a missing item as deleted', async () => {
    const calls = recordCalls(() => notFound)
    await expect(deleteSecret(SERVICE, ACCOUNT)).resolves.toBeUndefined()
    expect(calls[0]?.args).toEqual(['delete-generic-password', '-s', SERVICE, '-a', ACCOUNT])
  })

  it('writes and deletes outside the molylab: prefix are rejected; readKeychainItem reads "Claude Code-credentials-ab12cd34" raw', async () => {
    const calls = recordCalls(() => ok('{"claudeAiOauth":{}}\n'))
    const notOwned = t('errors.keychain.notOwned')

    await expect(writeSecret('other:svc', ACCOUNT, 'tok-1')).rejects.toThrow(notOwned)
    await expect(deleteSecret('other:svc', ACCOUNT)).rejects.toThrow(notOwned)
    await expect(readSecret('other:svc', ACCOUNT)).rejects.toThrow(notOwned)
    expect(calls).toEqual([])

    const raw = await readKeychainItem('Claude Code-credentials-ab12cd34', 'me')
    expect(raw).toBe('{"claudeAiOauth":{}}')
    expect(calls[0]?.args).toEqual([
      'find-generic-password',
      '-s',
      'Claude Code-credentials-ab12cd34',
      '-a',
      'me',
      '-w'
    ])
  })

  it('rejects names that could break the security command line and secrets too long for it', async () => {
    const calls = recordCalls(() => ok())
    const unsafe = t('errors.keychain.unsafeName')

    await expect(writeSecret(SERVICE, 'a" -w x\ndelete-generic-password', 'tok-1')).rejects.toThrow(
      unsafe
    )
    await expect(writeSecret('molylab:a\\b', ACCOUNT, 'tok-1')).rejects.toThrow(unsafe)
    await expect(writeSecret(SERVICE, 'header\0', 'tok-1')).rejects.toThrow(unsafe)
    await expect(readKeychainItem('Claude\r', 'me')).rejects.toThrow(unsafe)
    await expect(writeSecret(SERVICE, ACCOUNT, 'x'.repeat(4000))).rejects.toThrow(
      t('errors.keychain.tooLong')
    )
    expect(calls).toEqual([])
  })

  it('a failing security call never puts the value in the error', async () => {
    const value = 'tok-1'
    recordCalls(() => ({ code: 1, stdout: '', stderr: `bad input: ${value} ${encoded(value)}` }))

    const error = await writeSecret(SERVICE, ACCOUNT, value).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(Error)
    const message = (error as Error).message
    expect(message).toBe(t('errors.keychain.writeFailed', { code: 1 }))
    expect(message).not.toContain(value)
    expect(message).not.toContain(encoded(value))
  })

  it('a write that does not read back the same value is reported', async () => {
    recordCalls((args) => (args[0] === '-i' ? ok() : ok(`${encoded('tok-2')}\n`)))
    await expect(writeSecret(SERVICE, ACCOUNT, 'tok-1')).rejects.toThrow(
      t('errors.keychain.notVerified')
    )
  })

  it('claudeKeychainService hashes the NFC form of the config dir', () => {
    const nfc = '/Users/rémy/molylab/accounts/claude/c1'
    const nfd = '/Users/rémy/molylab/accounts/claude/c1'
    expect(claudeKeychainService(nfc)).toBe('Claude Code-credentials-c062a6a8')
    expect(claudeKeychainService(nfd)).toBe('Claude Code-credentials-c062a6a8')
  })

  it.skipIf(!process.env['MOLY_KEYCHAIN_TEST'])('live round trip', async () => {
    const service = `molylab:test:${randomUUID()}`
    const value = 'tok "1" ü'
    try {
      await writeSecret(service, 't', value)
      expect(await readSecret(service, 't')).toBe(value)
    } finally {
      await deleteSecret(service, 't')
    }
    expect(await readSecret(service, 't')).toBeNull()
  })

  const claudeDir = process.env['MOLY_KEYCHAIN_TEST_CLAUDE_DIR'] ?? ''
  it.skipIf(!claudeDir)(
    "live: claudeKeychainService finds a signed-in folder's login",
    async () => {
      const login = await readKeychainItem(claudeKeychainService(claudeDir), userInfo().username)
      expect(login).not.toBeNull()
    }
  )

  it('Claude credentials removal deletes the items under the path and its real path', async () => {
    const root = await mkdtemp(join(tmpdir(), 'moly-keychain-'))
    try {
      const real = join(root, 'real')
      const link = join(root, 'link')
      await mkdir(real)
      await symlink(real, link)
      const calls = recordCalls(() => ok())
      await claudeItems.remove(link)
      const services = calls.map((call) => call.args[2])
      expect(services).toEqual([link, await realpath(link)].map(claudeKeychainService))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

it('preflights the exact encoded command byte limit', async () => {
  for (const value of ['ü'.repeat(1400), 'ü'.repeat(1600)]) {
    const line = `add-generic-password -U -s "${SERVICE}" -a "${ACCOUNT}" -w ${encoded(value)}\n`
    expect(fitsKeychain(value)).toBe(Buffer.byteLength(line) <= 4096)
    const calls = recordCalls((args) => (args[0] === '-i' ? ok() : ok(`${encoded(value)}\n`)))
    if (fitsKeychain(value)) {
      await writeSecret(SERVICE, ACCOUNT, value)
      expect(calls[0].input).toBe(line)
    } else {
      await expect(writeSecret(SERVICE, ACCOUNT, value)).rejects.toThrow(
        t('errors.keychain.tooLong')
      )
      expect(calls).toEqual([])
    }
  }
})
