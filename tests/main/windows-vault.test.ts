import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { writeAtomically } from '../../src/main/atomic-write'
import { windowsVaultStore, type SecretCrypto } from '../../src/main/secrets/windows-vault'
import { t } from '../../src/renderer/src/strings/t'

const SERVICE = 'molylab:linear:acc'
const VALUE = 'lin_api_synthetic-value'
let dir: string
let file: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'moly-vault-'))
  file = join(dir, 'secrets.vault.json')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

// Seals by flipping every byte behind a marker; a value sealed under another marker does not open.
function fakeCrypto(marker = 'me', available = true): SecretCrypto {
  const flip = (bytes: Buffer): Buffer => Buffer.from(bytes.map((byte) => byte ^ 0x5a))
  return {
    available: () => available,
    seal: (text) => Buffer.concat([Buffer.from(`${marker}:`), flip(Buffer.from(text, 'utf8'))]),
    open: (sealed) => {
      const prefix = Buffer.from(`${marker}:`)
      if (!sealed.subarray(0, prefix.length).equals(prefix)) throw new Error('foreign key')
      return flip(sealed.subarray(prefix.length)).toString('utf8')
    }
  }
}

it('round-trips a value and never writes it or its base64 in plain text', async () => {
  const store = windowsVaultStore({ file, crypto: fakeCrypto() })
  await store.write(SERVICE, 'token', VALUE)

  expect(await store.read(SERVICE, 'token')).toBe(VALUE)
  const text = await readFile(file, 'utf8')
  expect(text).not.toContain(VALUE)
  expect(text).not.toContain(Buffer.from(VALUE).toString('base64'))
  expect(Object.keys(JSON.parse(text))).toEqual([JSON.stringify([SERVICE, 'token'])])
})

it('refuses to save when encryption is unavailable and writes nothing', async () => {
  const store = windowsVaultStore({ file, crypto: fakeCrypto('me', false) })

  await expect(store.write(SERVICE, 'token', VALUE)).rejects.toThrow(
    t('errors.secrets.encryptionUnavailable')
  )
  expect(existsSync(file)).toBe(false)
  expect(store.refusal(SERVICE, 'token', VALUE)).toBe('errors.secrets.encryptionUnavailable')
  expect(windowsVaultStore({ file, crypto: fakeCrypto() }).refusal(SERVICE, 'token', VALUE)).toBe(
    null
  )
})

it('sets a damaged file aside once and starts again from an empty vault', async () => {
  const store = windowsVaultStore({ file, crypto: fakeCrypto() })
  await writeFile(file, '{not json')

  await expect(store.read(SERVICE, 'token')).rejects.toThrow(
    t('errors.secrets.vaultDamaged', { name: 'secrets.vault.json.damaged' })
  )
  expect(await readFile(`${file}.damaged`, 'utf8')).toBe('{not json')
  expect(await store.read(SERVICE, 'token')).toBeNull()
  await store.write(SERVICE, 'token', VALUE)
  expect(await store.read(SERVICE, 'token')).toBe(VALUE)
})

it.each(['[]', '"text"', '{"a":1}'])('treats %s as a damaged file', async (text) => {
  await writeFile(file, text)
  await expect(
    windowsVaultStore({ file, crypto: fakeCrypto() }).remove(SERVICE, 'token')
  ).rejects.toThrow(t('errors.secrets.vaultDamaged', { name: 'secrets.vault.json.damaged' }))
  expect(existsSync(file)).toBe(false)
})

it('reports a value sealed by another user without breaking the other entries', async () => {
  await windowsVaultStore({ file, crypto: fakeCrypto('other') }).write(SERVICE, 'old', 'v-old')
  const store = windowsVaultStore({ file, crypto: fakeCrypto() })
  await store.write(SERVICE, 'token', VALUE)

  await expect(store.read(SERVICE, 'old')).rejects.toThrow(t('errors.secrets.undecryptable'))
  expect(await store.read(SERVICE, 'token')).toBe(VALUE)
  await store.write(SERVICE, 'old', 'v-new')
  expect(await store.read(SERVICE, 'old')).toBe('v-new')
})

it('keeps both of two concurrent saves', async () => {
  const slowWrite: typeof writeAtomically = async (path, text) => {
    await new Promise((resolve) => setImmediate(resolve))
    await writeAtomically(path, text)
  }
  const store = windowsVaultStore({ file, crypto: fakeCrypto(), write: slowWrite })

  await Promise.all([store.write(SERVICE, 'a', 'v-a'), store.write(SERVICE, 'b', 'v-b')])

  expect(await store.read(SERVICE, 'a')).toBe('v-a')
  expect(await store.read(SERVICE, 'b')).toBe('v-b')
})

it('removes an entry; a missing entry or file is fine', async () => {
  const store = windowsVaultStore({ file, crypto: fakeCrypto() })
  await store.remove(SERVICE, 'token')
  expect(existsSync(file)).toBe(false)

  await store.write(SERVICE, 'token', VALUE)
  await store.write(SERVICE, 'other', 'v')
  await store.remove(SERVICE, 'missing')
  await store.remove(SERVICE, 'token')
  expect(await store.read(SERVICE, 'token')).toBeNull()
  expect(await store.read(SERVICE, 'other')).toBe('v')
})

it('has no size limit', async () => {
  const store = windowsVaultStore({ file, crypto: fakeCrypto() })
  const long = 'ü'.repeat(20_000)
  expect(store.refusal(SERVICE, 'token', long)).toBeNull()
  await store.write(SERVICE, 'token', long)
  expect(await store.read(SERVICE, 'token')).toBe(long)
})

it.each([
  ['opens to another value', (): string => 'something else'],
  [
    'cannot be opened',
    (): string => {
      throw new Error('raw crypto detail')
    }
  ]
])('refuses a seal that %s and leaves the file as it was', async (_name, open) => {
  const store = windowsVaultStore({ file, crypto: fakeCrypto() })
  await store.write(SERVICE, 'token', VALUE)
  const before = await readFile(file, 'utf8')

  await expect(
    windowsVaultStore({ file, crypto: { ...fakeCrypto(), open } }).write(SERVICE, 'token', 'v2')
  ).rejects.toThrow(t('errors.secrets.notVerified'))
  expect(await readFile(file, 'utf8')).toBe(before)
})

it('reads nothing while encryption is unavailable and says so', async () => {
  await windowsVaultStore({ file, crypto: fakeCrypto() }).write(SERVICE, 'token', VALUE)
  const store = windowsVaultStore({ file, crypto: fakeCrypto('me', false) })

  await expect(store.read(SERVICE, 'token')).rejects.toThrow(
    t('errors.secrets.decryptionUnavailable')
  )
  expect(await store.read(SERVICE, 'missing')).toBeNull()
})
