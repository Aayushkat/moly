import { expect, it } from 'vitest'
import { decide } from '../../../src/main/guards/decide'
import { folderMatches } from '../../../src/main/guards/folder-rules'

const refused = {
  verdict: 'refuse',
  code: 1,
  message: 'This command is not available in this session.'
}

it.each([
  ['both folders empty', 'claude', {}, true],
  ['a matching folder', 'codex', { CODEX_HOME: '/a', MOLY_CODEX_HOME: '/a' }, true],
  ['a foreign folder', 'claude', { CLAUDE_CONFIG_DIR: '/b', MOLY_CLAUDE_CONFIG_DIR: '/a' }, false],
  ['inside a Grok session', 'claude', { MOLY_GROK_HOME: '/g' }, false],
  ['an empty Grok folder', 'grok', {}, false],
  ['a matching Grok folder', 'grok', { GROK_HOME: '/g', MOLY_GROK_HOME: '/g' }, true]
] as const)('in a session, %s: %s runs %s', (_, name, env, runs) => {
  const decision = decide(name, [], { MOLY_SESSION_ID: 's1', ...env }, 'mac')
  expect(decision).toEqual(
    runs ? { verdict: 'run', program: { find: name }, insert: { at: 0, args: [] } } : refused
  )
})

it.each(['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GROK_HOME', 'GH_CONFIG_DIR'] as const)(
  '%s spelled another way is the same folder on Windows, not on macOS',
  (variable) => {
    const env = { [variable]: 'c:/users/a/x', [`MOLY_${variable}`]: 'C:\\Users\\A\\x\\' }
    expect(folderMatches(variable, env, 'windows')).toBe(true)
    expect(folderMatches(variable, env, 'mac')).toBe(false)
  }
)

it.each(['mac', 'windows'] as const)('an empty GROK_HOME never matches on %s', (platform) => {
  expect(folderMatches('GROK_HOME', {}, platform)).toBe(false)
})

it('folder guards allow any folder outside a session', () => {
  expect(decide('grok', [], {}, 'mac')).toMatchObject({ verdict: 'run' })
})

const keychainDeny = '"/Users/a/Library/Keychains"="deny"'
const wrapperEnv = { MOLY_CODEX_EXECUTABLE: '/bin/codex', MOLY_CODEX_CREDENTIAL_DENY: keychainDeny }
const flags = (filesystem: string): string[] =>
  [
    'permissions.moly-full-access.extends=":workspace"',
    'permissions.moly-full-access.network.enabled=true',
    `permissions.moly-full-access.filesystem={${filesystem}}`,
    'default_permissions=":workspace"',
    'approval_policy="never"',
    'allow_login_shell=false'
  ].flatMap((flag) => ['-c', flag])

it('the Codex wrapper adds the Full access profile after app-server, with and without git writes', () => {
  expect(decide('codex-wrapper', ['app-server', '-x'], wrapperEnv, 'mac')).toEqual({
    verdict: 'run',
    program: { path: '/bin/codex' },
    insert: { at: 1, args: flags(keychainDeny) }
  })
  expect(
    decide(
      'codex-wrapper',
      ['app-server'],
      { ...wrapperEnv, MOLY_CODEX_GIT_WRITES: '"/g"="write"' },
      'mac'
    )
  ).toMatchObject({ insert: { at: 1, args: flags(`${keychainDeny},"/g"="write"`) } })
})

it('the Codex wrapper passes other commands through and refuses missing variables', () => {
  expect(decide('codex-wrapper', ['--version'], wrapperEnv, 'mac')).toMatchObject({
    insert: { at: 0, args: [] }
  })
  expect(decide('codex-wrapper', ['--version'], {}, 'mac')).toEqual({
    verdict: 'refuse',
    code: 1,
    message: 'MOLY_CODEX_EXECUTABLE is not set'
  })
  expect(
    decide(
      'codex-wrapper',
      ['app-server'],
      { ...wrapperEnv, MOLY_CODEX_CREDENTIAL_DENY: '' },
      'mac'
    )
  ).toEqual({ verdict: 'refuse', code: 1, message: 'MOLY_CODEX_CREDENTIAL_DENY is not set' })
})

it('on Windows the Codex wrapper and guard move the sign-in to the file store', () => {
  const store = ['-c', 'cli_auth_credentials_store="file"']
  expect(decide('codex-wrapper', ['app-server'], wrapperEnv, 'windows')).toMatchObject({
    insert: { at: 1, args: [...flags(keychainDeny), ...store] }
  })
  expect(decide('codex', ['exec', 'x'], {}, 'windows')).toEqual({
    verdict: 'run',
    program: { find: 'codex' },
    insert: { at: 0, args: store }
  })
  expect(decide('codex-wrapper', ['--version'], wrapperEnv, 'windows')).toMatchObject({
    insert: { at: 0, args: store }
  })
  expect(decide('codex', ['exec', 'x'], {}, 'mac')).toMatchObject({ insert: { at: 0, args: [] } })
  expect(decide('claude', [], {}, 'windows')).toMatchObject({ insert: { at: 0, args: [] } })
})
