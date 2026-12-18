import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { setSecurityRunner } from '../../src/main/secrets/mac-keychain'
import {
  deleteSecret,
  readSecret,
  setOwnedSecretStore,
  writeSecret
} from '../../src/main/secrets/owned'
import { secretsFor } from '../../src/main/secrets/select'
import { testSecretStore } from '../../src/main/test-secrets'

const SERVICE = 'molylab:test:secret'
let userData: string

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'moly-test-secrets-'))
  setSecurityRunner(async () => {
    throw new Error('the Keychain was reached')
  })
})

afterEach(() => {
  setOwnedSecretStore(null)
  setSecurityRunner(null)
  rmSync(userData, { recursive: true, force: true })
})

it('is never active without MOLY_TEST_HIDDEN=1', () => {
  for (const value of [undefined, '', '0', 'true']) {
    expect(testSecretStore({ MOLY_TEST_HIDDEN: value }, userData)).toBeNull()
  }
})

it('keeps secrets in a private file under user data instead of the Keychain', async () => {
  const test = testSecretStore({ MOLY_TEST_HIDDEN: '1' }, userData)
  const secrets = secretsFor('mac', {
    vaultFile: join(userData, 'unused.vault.json'),
    crypto: { available: () => false, seal: () => Buffer.alloc(0), open: () => '' },
    claudeBase: userData,
    test
  })
  setOwnedSecretStore(secrets.owned)

  expect(await readSecret(SERVICE, 'token')).toBeNull()
  await Promise.all([
    writeSecret(SERVICE, 'token', 'tok-1'),
    writeSecret('molylab:mcp:s1:linear', 'header', 'tok-2')
  ])
  expect(await readSecret(SERVICE, 'token')).toBe('tok-1')
  expect(await readSecret('molylab:mcp:s1:linear', 'header')).toBe('tok-2')
  expect(await secrets.claude.read(null)).toEqual([])
  expect(statSync(join(userData, 'test-secrets.json')).mode & 0o777).toBe(0o600)

  await deleteSecret(SERVICE, 'token')
  expect(await readSecret(SERVICE, 'token')).toBeNull()
  expect(await readSecret('molylab:mcp:s1:linear', 'header')).toBe('tok-2')
})
