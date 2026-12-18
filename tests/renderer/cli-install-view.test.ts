import { expect, it } from 'vitest'
import {
  cliStatus,
  installFixesSignIn,
  installFixesStart
} from '../../src/renderer/src/cli-install-view'
import { t } from '../../src/renderer/src/strings/t'
import type { CliCheck, CliInstallEvent } from '../../src/shared/types'
import { NO_READ_ERRORS } from '../fixtures/cli-check'

const check = (overrides: Partial<CliCheck> = {}): CliCheck => ({
  current: { claude: null, codex: '0.62', grok: null },
  readErrors: NO_READ_ERRORS,
  verified: { claude: null, codex: null },
  state: 'unverified',
  results: [],
  ...overrides
})

const failed: CliInstallEvent = {
  type: 'cli-install',
  agent: 'claude',
  state: 'failed',
  reason: 'offline',
  output: 'irm failed',
  folders: ['C:\\Users\\a\\.local\\bin']
}

it('offers Install for a missing CLI on Windows only', () => {
  expect(cliStatus('claude', check(), undefined, 'windows')).toEqual({
    kind: 'missing',
    installable: true
  })
  expect(cliStatus('claude', check(), undefined, 'mac')).toEqual({
    kind: 'missing',
    installable: false
  })
})

it('shows why a CLI found on PATH gave no version instead of Install', () => {
  const broken = check({ readErrors: { ...NO_READ_ERRORS, claude: 'claude --version exited 1' } })
  expect(cliStatus('claude', broken, undefined, 'windows')).toEqual({
    kind: 'unreadable',
    reason: 'claude --version exited 1'
  })
})

it('says nothing before the first CLI check arrives', () => {
  expect(cliStatus('claude', null, undefined, 'windows')).toEqual({ kind: 'unknown' })
})

it('shows Installing… while the installer runs', () => {
  const installing: CliInstallEvent = { type: 'cli-install', agent: 'claude', state: 'installing' }
  expect(cliStatus('claude', check(), installing, 'windows')).toEqual({ kind: 'installing' })
})

it('shows not installed when a later check finds an installed CLI gone', () => {
  const installed: CliInstallEvent = {
    type: 'cli-install',
    agent: 'claude',
    state: 'installed',
    version: '2.1.4',
    output: '',
    folders: []
  }
  expect(cliStatus('claude', check(), installed, 'windows')).toEqual({
    kind: 'missing',
    installable: true
  })
})

it('keeps a failed install with its output until a version is read', () => {
  expect(cliStatus('claude', check(), failed, 'windows')).toEqual({
    kind: 'failed',
    reason: 'offline',
    output: 'irm failed',
    folders: ['C:\\Users\\a\\.local\\bin']
  })
  const found = check({ current: { claude: '2.1.4', codex: null, grok: null } })
  expect(cliStatus('claude', found, failed, 'windows')).toEqual({
    kind: 'version',
    version: '2.1.4'
  })
})

it('offers Install for a failed start only when the CLI was not found, on Windows', () => {
  const oldOrBroken = check({
    current: { claude: null, codex: '0.1', grok: null },
    readErrors: { ...NO_READ_ERRORS, claude: 'claude --version exited 1' }
  })
  expect(installFixesStart('grok', check(), 'windows')).toBe(true)
  expect(installFixesStart('grok', check(), 'mac')).toBe(false)
  expect(installFixesStart('grok', null, 'windows')).toBe(false)
  expect(installFixesStart('codex', oldOrBroken, 'windows')).toBe(false)
  expect(installFixesStart('claude', oldOrBroken, 'windows')).toBe(false)
})

it('offers Install for a refused sign-in only when the refusal says that CLI was not found', () => {
  const inFolders = t('errors.notFoundInFolders', { bin: 'grok', folders: 'C:\\bin' })
  expect(installFixesSignIn('grok', inFolders, check(), 'windows')).toBe(true)
  expect(
    installFixesSignIn('grok', t('errors.notFoundOnPath', { bin: 'grok' }), check(), 'windows')
  ).toBe(true)
  expect(installFixesSignIn('claude', inFolders, check(), 'windows')).toBe(false)
  expect(installFixesSignIn('grok', t('errors.accountLoginBusy'), check(), 'windows')).toBe(false)
  expect(
    installFixesSignIn('github', t('errors.notFoundOnPath', { bin: 'gh' }), check(), 'windows')
  ).toBe(false)
})
