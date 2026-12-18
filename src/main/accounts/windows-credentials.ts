import { win32 } from 'node:path'
import { t } from '../../renderer/src/strings/t'

export interface WindowsAppData {
  appData: string
  localAppData: string
}

/** Where Windows keeps saved credentials, and Moly's own vault file. */
export type WindowsCredentialPlaces = WindowsAppData & { secretsVault: string }

export function windowsCredentialPlaces(
  env: NodeJS.ProcessEnv,
  secretsVault: string
): WindowsCredentialPlaces {
  const appData = env['APPDATA']
  const localAppData = env['LOCALAPPDATA']
  if (!appData || !localAppData) throw new Error(t('errors.isolation.noAppData'))
  return { appData, localAppData, secretsVault }
}

/** Where Windows keeps saved credentials and the keys that decrypt them. */
export function windowsCredentialFolders({ appData, localAppData }: WindowsAppData): string[] {
  return [
    win32.join(appData, 'Microsoft', 'Credentials'),
    win32.join(localAppData, 'Microsoft', 'Credentials'),
    win32.join(appData, 'Microsoft', 'Protect'),
    win32.join(localAppData, 'Microsoft', 'Vault')
  ]
}

/** Programs that read the credential stores. */
export const WINDOWS_CREDENTIAL_TOOLS = ['cmdkey', 'vaultcmd'] as const

/** Text a command reading the credential stores holds: PowerShell modules, .NET and Win32 names, and the folders. */
export const WINDOWS_CREDENTIAL_TEXT = [
  'Get-StoredCredential',
  'CredentialManager',
  'PasswordVault',
  'CredRead',
  'CredEnumerate',
  'ProtectedData',
  'CryptUnprotectData',
  ...['Credentials', 'Protect', 'Vault'].flatMap((folder) => [
    `Microsoft\\${folder}`,
    `Microsoft/${folder}`
  ])
]
