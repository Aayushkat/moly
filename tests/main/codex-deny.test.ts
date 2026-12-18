import { parse as parseToml } from 'smol-toml'
import { expect, it } from 'vitest'
import { codexCredentialDeny } from '../../src/main/agents/codex-deny'

const table = (entries: string): unknown => parseToml(`filesystem = {${entries}}`).filesystem

it("denies the real home's keychains on macOS", () => {
  expect(codexCredentialDeny({ platform: 'mac', realHome: '/Users/x' })).toBe(
    '"/Users/x/Library/Keychains"="deny"'
  )
})

it("denies the four credential folders and Moly's vault on Windows, as one TOML inline table", () => {
  const entries = codexCredentialDeny({
    platform: 'windows',
    appData: 'C:\\Users\\x\\AppData\\Roaming',
    localAppData: 'C:\\Users\\x\\AppData\\Local',
    secretsVault: 'C:\\Users\\x\\AppData\\Roaming\\Moly Lab\\secrets.vault.json'
  })
  expect(table(entries)).toEqual({
    'C:\\Users\\x\\AppData\\Roaming\\Microsoft\\Credentials': 'deny',
    'C:\\Users\\x\\AppData\\Local\\Microsoft\\Credentials': 'deny',
    'C:\\Users\\x\\AppData\\Roaming\\Microsoft\\Protect': 'deny',
    'C:\\Users\\x\\AppData\\Local\\Microsoft\\Vault': 'deny',
    'C:\\Users\\x\\AppData\\Roaming\\Moly Lab\\secrets.vault.json': 'deny'
  })
})
