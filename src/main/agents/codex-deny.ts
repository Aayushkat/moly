import { posix } from 'node:path'
import {
  windowsCredentialFolders,
  type WindowsCredentialPlaces
} from '../accounts/windows-credentials'

export type CredentialStores =
  { platform: 'mac'; realHome: string } | ({ platform: 'windows' } & WindowsCredentialPlaces)

// Entries of the Full access profile's filesystem table (src/main/guards/codex-flags.ts): with the
// network on, Codex's sandbox lets commands reach the system's credential services, so only
// denying reads of the files behind them keeps saved credentials out of reach. JSON quoting is
// valid TOML key quoting.
export function codexCredentialDeny(stores: CredentialStores): string {
  const denied =
    stores.platform === 'mac'
      ? [posix.join(stores.realHome, 'Library', 'Keychains')]
      : [...windowsCredentialFolders(stores), stores.secretsVault]
  return denied.map((path) => `${JSON.stringify(path)}="deny"`).join(',')
}
