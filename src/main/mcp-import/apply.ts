import type { AppState, McpImportSkip, McpServerConfig } from '../../shared/types'
import { byId } from '../../shared/by-id'
import { t } from '../../renderer/src/strings/t'
import type { writeSecret } from '../secrets/owned'
import { assignMcpServer, saveMcpServer } from '../space-settings'
import type { UsableEntry } from './parse'
import { findMcpImports, importStatus } from './scan'

function save(
  draft: AppState,
  entry: UsableEntry,
  write: typeof writeSecret
): Promise<McpServerConfig> {
  if (entry.transport === 'http') {
    return saveMcpServer(
      draft,
      {
        name: entry.name,
        transport: 'http',
        url: entry.url,
        ...(entry.headerName === null ? {} : { headerName: entry.headerName })
      },
      entry.headerValue
        ? { header: entry.headerValue }
        : { missing: { header: entry.headerName !== null } },
      write
    )
  }
  return saveMcpServer(
    draft,
    { name: entry.name, transport: 'stdio', command: entry.command, args: entry.args },
    {
      env: entry.envValues,
      missing: { env: entry.envNames.filter((name) => !Object.hasOwn(entry.envValues, name)) }
    },
    write
  )
}

/**
 * Rereads the files and adds the chosen entries that are still new to Moly and to the space.
 * Chosen entries are taken in order, so of two with one name the first is added and the second
 * skipped as taken. Values go only to the Keychain through `write`; the source files are never written.
 */
export async function importMcpServers(
  draft: AppState,
  keys: readonly string[],
  spaceId: string,
  write: typeof writeSecret
): Promise<McpImportSkip[]> {
  byId(draft.spaces, spaceId, 'space')
  const { found } = await findMcpImports(draft)
  const skipped: McpImportSkip[] = []
  for (const key of new Set(keys)) {
    const entry = found.find((item) => item.key === key)?.entry
    if (entry === undefined) {
      skipped.push({ key, reason: t('errors.mcp.importChanged') })
      continue
    }
    if (entry.reason !== null) {
      skipped.push({ key, reason: entry.reason })
      continue
    }
    const { reason } = importStatus(entry, draft.mcpServers)
    if (reason !== null) {
      skipped.push({ key, reason })
      continue
    }
    const server = await save(draft, entry, write)
    assignMcpServer(draft, { spaceId }, server.id, true)
  }
  return skipped
}
