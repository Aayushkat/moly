import type { Platform } from '../../shared/platform'
import {
  fileClaudeCredentials,
  keychainClaudeCredentials,
  type ClaudeCredentials
} from './claude-credentials'
import { deleteKeychainItem, macKeychainStore, readKeychainItem } from './mac-keychain'
import type { SecretStore } from './owned'
import { windowsVaultStore, type SecretCrypto } from './windows-vault'

/**
 * The secret stores for a system. A test store replaces Moly's own store; on macOS it also holds
 * Claude's Keychain items, so tests never reach the login Keychain.
 */
export function secretsFor(
  platform: Platform,
  o: { vaultFile: string; crypto: SecretCrypto; claudeBase: string; test: SecretStore | null }
): { owned: SecretStore; claude: ClaudeCredentials } {
  if (platform === 'windows') {
    return {
      owned: o.test ?? windowsVaultStore({ file: o.vaultFile, crypto: o.crypto }),
      claude: fileClaudeCredentials(o.claudeBase)
    }
  }
  return {
    owned: o.test ?? macKeychainStore(),
    claude: keychainClaudeCredentials(
      o.test ?? { read: readKeychainItem, remove: deleteKeychainItem }
    )
  }
}
