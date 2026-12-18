import { join } from 'node:path'
import {
  OUTSIDE_APPS_ADDRESS_FILE,
  OUTSIDE_APPS_ADDRESS_FILE_ENV,
  OUTSIDE_APPS_TOKEN_ENV
} from '../../shared/outside-apps'
import type { OutsideAppKind } from '../../shared/types'

export function connectionSnippet(
  kind: OutsideAppKind,
  executable: string,
  bridge: string,
  userData: string,
  token: string
): string {
  const stdio = {
    command: executable,
    args: [bridge],
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      [OUTSIDE_APPS_ADDRESS_FILE_ENV]: join(userData, OUTSIDE_APPS_ADDRESS_FILE),
      [OUTSIDE_APPS_TOKEN_ENV]: token
    }
  }
  return JSON.stringify(kind === 'claude' ? { mcpServers: { moly: stdio } } : stdio, null, 2)
}
