import { mkdtempSync, rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { claudeKeychainService } from '../../src/main/secrets/claude-credentials'
import { setSecurityRunner, type SecurityRunner } from '../../src/main/secrets/mac-keychain'
import type { SecretStore } from '../../src/main/secrets/owned'
import { secretsFor } from '../../src/main/secrets/select'
import type { SecretCrypto } from '../../src/main/secrets/windows-vault'

let dir: string
const security = vi.fn<SecurityRunner>(async () => ({ code: 44, stdout: '', stderr: '' }))
const crypto: SecretCrypto = {
  available: () => true,
  seal: (text) => Buffer.from(`sealed:${text}`),
  open: (sealed) => sealed.toString().slice('sealed:'.length)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'moly-secrets-select-'))
  security.mockClear()
  setSecurityRunner(security)
})
afterEach(() => {
  setSecurityRunner(null)
  rmSync(dir, { recursive: true, force: true })
})

function testStore(): SecretStore {
  return {
    read: vi.fn(async () => null),
    write: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    refusal: () => null
  }
}

const options = (test: SecretStore | null): Parameters<typeof secretsFor>[1] => ({
  vaultFile: join(dir, 'secrets.vault.json'),
  crypto,
  claudeBase: dir,
  test
})

it('mac without a test store: owned secrets and Claude items in the login Keychain', async () => {
  const { owned, claude } = secretsFor('mac', options(null))
  expect(await owned.read('molylab:x', 'a')).toBeNull()
  expect(await claude.read('/account')).toEqual([])
  expect(security.mock.calls.map(([args]) => args[2])).toEqual([
    'molylab:x',
    claudeKeychainService('/account')
  ])
})

it('mac with a test store: both go to it and the Keychain is never reached', async () => {
  const test = testStore()
  const { owned, claude } = secretsFor('mac', options(test))
  expect(owned).toBe(test)
  await claude.read(null)
  await claude.remove(join(dir, 'gone'))
  expect(test.read).toHaveBeenCalledWith('Claude Code-credentials', expect.any(String), undefined)
  expect(test.remove).toHaveBeenCalledWith(
    claudeKeychainService(join(dir, 'gone')),
    expect.any(String)
  )
  expect(security).not.toHaveBeenCalled()
})

it('windows without a test store: the vault file and Claude sign-in file', async () => {
  const { owned, claude } = secretsFor('windows', options(null))
  await owned.write('molylab:x', 'a', 'v')
  expect(await readFile(join(dir, 'secrets.vault.json'), 'utf8')).toContain(
    Buffer.from('sealed:v').toString('base64')
  )
  await writeFile(join(dir, '.credentials.json'), '{}')
  expect(await claude.read(null)).toEqual(['{}'])
  expect(security).not.toHaveBeenCalled()
})

it('windows with a test store: owned secrets in it, Claude still from its sign-in file', async () => {
  const test = testStore()
  const { owned, claude } = secretsFor('windows', options(test))
  expect(owned).toBe(test)
  await writeFile(join(dir, '.credentials.json'), '{}')
  expect(await claude.read(null)).toEqual(['{}'])
  expect(test.read).not.toHaveBeenCalled()
  expect(security).not.toHaveBeenCalled()
})
