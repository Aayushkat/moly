import { createHash } from 'node:crypto'
import { readFile, realpath, unlink } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { hasCode, unlessCode } from '../errno'
import type { deleteKeychainItem, readKeychainItem } from './mac-keychain'

/** Where Claude Code keeps an account's sign-in; Moly only reads it and deletes it with the account. */
export interface ClaudeCredentials {
  /** Candidate JSON texts of the sign-in, best first. */
  read(configDir: string | null, signal?: AbortSignal): Promise<string[]>
  remove(configDir: string): Promise<void>
}

export const CLAUDE_DEFAULT_KEYCHAIN_SERVICE = 'Claude Code-credentials'

// The Keychain account for this service is the macOS user name.
export function claudeKeychainService(configDir: string): string {
  const hash = createHash('sha256').update(configDir.normalize('NFC')).digest('hex')
  return `${CLAUDE_DEFAULT_KEYCHAIN_SERVICE}-${hash.slice(0, 8)}`
}

// Claude Code may hash either the configured path or its real path, so both names are used.
export async function claudeKeychainServices(configDir: string): Promise<string[]> {
  let real: string
  try {
    real = await realpath(configDir)
  } catch (error) {
    if (!hasCode(error, 'ENOENT') && !hasCode(error, 'ENOTDIR')) throw error
    real = configDir
  }
  return [...new Set([configDir, real].map(claudeKeychainService))]
}

async function removing(work: () => Promise<void>): Promise<void> {
  try {
    await work()
  } catch (error) {
    throw new Error(t('errors.accountCredentialsRemoveFailed'), { cause: error })
  }
}

export function keychainClaudeCredentials(items: {
  read: typeof readKeychainItem
  remove: typeof deleteKeychainItem
}): ClaudeCredentials {
  return {
    async read(configDir, signal) {
      const services =
        configDir === null
          ? [CLAUDE_DEFAULT_KEYCHAIN_SERVICE]
          : await claudeKeychainServices(configDir)
      const found: string[] = []
      for (const service of services) {
        const value = await items.read(service, userInfo().username, signal)
        if (value) found.push(value)
      }
      return found
    },
    remove: (configDir) =>
      removing(async () => {
        for (const service of await claudeKeychainServices(configDir)) {
          await items.remove(service, userInfo().username)
        }
      })
  }
}

// Where Claude Code keeps the sign-in outside macOS: `.credentials.json` in its config folder.
export function fileClaudeCredentials(defaultDir: string): ClaudeCredentials {
  const file = (configDir: string | null): string =>
    join(configDir ?? defaultDir, '.credentials.json')
  return {
    async read(configDir) {
      const text = await unlessCode('ENOENT', null, readFile(file(configDir), 'utf8'))
      return text === null ? [] : [text]
    },
    remove: (configDir) => removing(() => unlessCode('ENOENT', undefined, unlink(file(configDir))))
  }
}

let current: ClaudeCredentials | null = null

export function setClaudeCredentials(source: ClaudeCredentials | null): void {
  current = source
}

export function claudeCredentials(): ClaudeCredentials {
  if (!current) throw new Error(t('errors.secrets.notReady'))
  return current
}
