import type { McpImportResult, McpImportRow, McpImportSource } from '../../shared/types'
import { isAuthorizationHeader } from './mcp-form'
import { t, type StringKey } from './strings/t'

export interface McpImportGroup {
  file: string
  source: McpImportSource
  rows: McpImportRow[]
}

export interface McpImportedServer {
  id: string
  name: string
  missing: boolean
}

export const SOURCE_LABEL: Record<McpImportSource, StringKey> = {
  'claude-user': 'mcp.import.claudeUser',
  'mcp-json': 'mcp.import.mcpJson',
  codex: 'mcp.import.codexFile'
}

/** Rows by the file they were found in, files in the order the scan read them. */
export function importGroups(rows: readonly McpImportRow[]): McpImportGroup[] {
  const groups = new Map<string, McpImportGroup>()
  for (const row of rows) {
    const group = groups.get(row.file) ?? { file: row.file, source: row.source, rows: [] }
    group.rows.push(row)
    groups.set(row.file, group)
  }
  return [...groups.values()]
}

export function importCounts(
  rows: readonly McpImportRow[]
): Record<McpImportRow['status'], number> {
  const counts = { new: 0, added: 0, refused: 0 }
  for (const { status } of rows) counts[status] += 1
  return counts
}

/** Where Claude Code keeps the entry: for the user or for one project; null for Codex. */
export function importScope(row: McpImportRow): string | null {
  if (row.source === 'codex') return null
  if (row.source === 'mcp-json') return t('mcp.import.project')
  if (row.project === null) return t('mcp.import.user')
  const name = row.project.split(/[\\/]/).filter(Boolean).pop() ?? row.project
  return t('mcp.import.inProject', { name })
}

export const missingValues = (row: McpImportRow): string[] => row.values?.missing ?? []

export const needsAuthorization = (rows: readonly McpImportRow[]): boolean =>
  rows.some((row) => row.transport === 'http' && missingValues(row).some(isAuthorizationHeader))

const newRows = (rows: readonly McpImportRow[]): McpImportRow[] =>
  rows.filter(({ status }) => status === 'new')

/** Moly Lab keeps one server per name, so a new row shares its name with another new row. */
export const sharesName = (rows: readonly McpImportRow[], row: McpImportRow): boolean =>
  newRows(rows).some((other) => other.key !== row.key && other.name === row.name)

/** The new rows ticked when the list opens: the first of each name. */
export function firstNewKeys(rows: readonly McpImportRow[]): string[] {
  const seen = new Set<string>()
  return newRows(rows).flatMap(({ key, name }) => {
    if (seen.has(name)) return []
    seen.add(name)
    return [key]
  })
}

/** Ticking a row unticks the new rows with its name; ticking it again unticks it. */
export function togglePick(
  rows: readonly McpImportRow[],
  picked: ReadonlySet<string>,
  key: string
): Set<string> {
  if (picked.has(key)) return new Set([...picked].filter((item) => item !== key))
  const name = rows.find((row) => row.key === key)?.name
  const others = newRows(rows).filter((row) => row.name === name && row.key !== key)
  return new Set([...picked].filter((item) => !others.some((row) => row.key === item)).concat(key))
}

/** The servers an import added, in list order, and whether each still needs a value. */
export function importedServers(
  rows: readonly McpImportRow[],
  keys: readonly string[],
  result: McpImportResult
): McpImportedServer[] {
  const skipped = new Set(result.skipped.map(({ key }) => key))
  return rows
    .filter(({ key }) => keys.includes(key) && !skipped.has(key))
    .flatMap((row) => {
      const server = result.state.mcpServers.find(({ name }) => name === row.name)
      return server
        ? [{ id: server.id, name: row.name, missing: missingValues(row).length > 0 }]
        : []
    })
}
