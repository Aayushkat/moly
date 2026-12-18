import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { mkdir, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  claudeKeychainService,
  fileClaudeCredentials,
  keychainClaudeCredentials
} from '../../src/main/secrets/claude-credentials'
import { t } from '../../src/renderer/src/strings/t'

// The sign-in file as Claude Code writes it outside macOS (per its authentication docs); values synthetic.
const SAMPLE = JSON.stringify({
  claudeAiOauth: {
    accessToken: 'synthetic-access',
    refreshToken: 'synthetic-refresh',
    expiresAt: 1763000000000,
    scopes: ['user:inference'],
    subscriptionType: 'max'
  }
})

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'moly-claude-credentials-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('Keychain source asks the configured-path name, then the real-path name, as the OS user', async () => {
  const real = join(root, 'real')
  const alias = join(root, 'alias')
  await mkdir(real)
  await symlink(real, alias)
  const read = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(SAMPLE)
  const source = keychainClaudeCredentials({ read, remove: vi.fn() })

  expect(await source.read(alias)).toEqual([SAMPLE])
  expect(read.mock.calls).toEqual([
    [claudeKeychainService(alias), userInfo().username, undefined],
    [claudeKeychainService(await realpath(alias)), userInfo().username, undefined]
  ])
})

it('Keychain source reads the default service for the default folder', async () => {
  const read = vi.fn().mockResolvedValue(SAMPLE)
  const signal = new AbortController().signal
  expect(await keychainClaudeCredentials({ read, remove: vi.fn() }).read(null, signal)).toEqual([
    SAMPLE
  ])
  expect(read).toHaveBeenCalledExactlyOnceWith(
    'Claude Code-credentials',
    userInfo().username,
    signal
  )
})

it('Keychain source reports a failed removal without its detail', async () => {
  const remove = vi.fn().mockRejectedValue(new Error('private detail'))
  await expect(keychainClaudeCredentials({ read: vi.fn(), remove }).remove(root)).rejects.toThrow(
    t('errors.accountCredentialsRemoveFailed')
  )
})

it('file source reads .credentials.json in the given folder or the default one', async () => {
  const account = join(root, 'account')
  await mkdir(account)
  await writeFile(join(account, '.credentials.json'), SAMPLE)
  const source = fileClaudeCredentials(account)

  expect(await source.read(account)).toEqual([SAMPLE])
  expect(await source.read(null)).toEqual([SAMPLE])
  expect(await source.read(root)).toEqual([])
})

it('file source removes only .credentials.json and accepts a missing one', async () => {
  await writeFile(join(root, '.credentials.json'), SAMPLE)
  await writeFile(join(root, 'settings.json'), '{}')
  const source = fileClaudeCredentials(root)

  await source.remove(root)
  expect(existsSync(join(root, '.credentials.json'))).toBe(false)
  expect(existsSync(join(root, 'settings.json'))).toBe(true)
  await expect(source.remove(root)).resolves.toBeUndefined()
})
