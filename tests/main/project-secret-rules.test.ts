import { expect, it } from 'vitest'
import { secretNameRefusal, secretValueRefusal } from '../../src/main/secrets/project-secret-rules'

it.each(['STRIPE_KEY', 'api_token', '_X', 'A1'])('accepts %s as a secret name', (name) => {
  expect(secretNameRefusal(name)).toBeNull()
})

it.each(['', '1KEY', 'MY-KEY', 'MY KEY', 'KEY\n', 'K'.repeat(129), 'КЛЮЧ'])(
  'refuses the malformed name %j',
  (name) => {
    expect(secretNameRefusal(name)).toBe('projectSecrets.badName')
  }
)

it.each([
  'PATH',
  'Path',
  'HOME',
  'NODE_OPTIONS',
  'DYLD_INSERT_LIBRARIES',
  'LD_PRELOAD',
  'MOLY_ANYTHING',
  'moly_x',
  'GH_TOKEN',
  'ANTHROPIC_API_KEY',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'GIT_CONFIG_KEY_0',
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
  'GROK_HOME',
  'USERPROFILE',
  'SYSTEMROOT',
  'TMPDIR',
  'XDG_CONFIG_HOME',
  'ZDOTDIR',
  'GIT_CONFIG_GLOBAL',
  'MCP_TOOL_TIMEOUT',
  'GROK_SANDBOX'
])('refuses the reserved name %s', (name) => {
  expect(secretNameRefusal(name)).toBe('projectSecrets.reservedName')
})

it('takes a one-line value and refuses empty, multi-line, NUL and over-long ones', () => {
  expect(secretValueRefusal('sk_live_123')).toBeNull()
  expect(secretValueRefusal('')).toBe('projectSecrets.emptyValue')
  expect(secretValueRefusal('a\nb')).toBe('projectSecrets.multilineValue')
  expect(secretValueRefusal('a\rb')).toBe('projectSecrets.multilineValue')
  expect(secretValueRefusal('a\0b')).toBe('projectSecrets.multilineValue')
  expect(secretValueRefusal('x'.repeat(32_768))).toBe('projectSecrets.longValue')
})
