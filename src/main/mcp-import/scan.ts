import { createHmac, randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { join, resolve } from 'node:path'
import type {
  AppState,
  McpImportRow,
  McpImportScan,
  McpImportSource,
  McpImportValues,
  McpServerConfig
} from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { MAX_CLAUDE_JSON_BYTES, readTextFile } from '../config/readers/common'
import { withTilde } from '../../shared/home-path'
import { paths } from '../paths'
import { platform } from '../platform'
import { parseImportable, UnreadableImport, type ImportableEntry, type UsableEntry } from './parse'

interface ImportFile {
  path: string
  source: McpImportSource
  /** The project a .mcp.json belongs to. */
  project: string | null
}

export interface FoundEntry {
  key: string
  file: string
  source: McpImportSource
  entry: ImportableEntry
}

// Keys reach the renderer and hash literal secret values, so they are keyed per run, never a bare digest.
const KEY_SECRET = randomBytes(32)

function entryKey(file: string, entry: ImportableEntry): string {
  return createHmac('sha256', KEY_SECRET)
    .update(JSON.stringify([file, entry]))
    .digest('hex')
}

const VENDOR_FILES = {
  claude: { name: '.claude.json', source: 'claude-user' },
  codex: { name: 'config.toml', source: 'codex' }
} as const

function vendorFile(root: string, vendor: keyof typeof VENDOR_FILES): ImportFile {
  const { name, source } = VENDOR_FILES[vendor]
  return { path: join(root, name), source, project: null }
}

function importFiles(state: AppState): ImportFile[] {
  const files: ImportFile[] = [
    vendorFile(paths.realHome(), 'claude'),
    ...state.projects.map((project) => ({
      path: join(project.repoPath, '.mcp.json'),
      source: 'mcp-json' as const,
      project: project.repoPath
    })),
    vendorFile(paths.codexBase(), 'codex'),
    ...state.aiAccounts.flatMap(({ vendor, configDir }) =>
      vendor === 'claude' || vendor === 'codex' ? [vendorFile(configDir, vendor)] : []
    )
  ]
  return [...new Map(files.map((file) => [resolve(file.path), file])).values()]
}

/** Every MCP server entry in the person's Claude Code and Codex files, literal values included; main process only. */
export async function findMcpImports(
  state: AppState
): Promise<{ found: FoundEntry[]; unreadable: McpImportScan['unreadable'] }> {
  const projectPaths = state.projects.map(({ repoPath }) => repoPath)
  const found: FoundEntry[] = []
  const unreadable: McpImportScan['unreadable'] = []
  for (const file of importFiles(state)) {
    const read = await readTextFile(
      file.path,
      file.source === 'claude-user' ? MAX_CLAUDE_JSON_BYTES : undefined
    )
    if ('missing' in read) continue
    if ('error' in read) {
      unreadable.push({ file: file.path, reason: read.error })
      continue
    }
    let entries: ImportableEntry[]
    try {
      entries = parseImportable(file.source, read.text, projectPaths)
    } catch (error) {
      if (!(error instanceof UnreadableImport)) throw error
      unreadable.push({ file: file.path, reason: error.message })
      continue
    }
    for (const parsed of entries) {
      const entry = { ...parsed, project: parsed.project ?? file.project }
      found.push({ key: entryKey(file.path, entry), file: file.path, source: file.source, entry })
    }
  }
  return { found, unreadable }
}

// saveMcpServer stores the url and command trimmed.
function sameDefinition(entry: UsableEntry, server: McpServerConfig): boolean {
  if (entry.transport === 'http') {
    return server.transport === 'http' && server.url === entry.url.trim()
  }
  return (
    server.transport === 'stdio' &&
    server.command === entry.command.trim() &&
    isDeepStrictEqual(server.args ?? [], entry.args)
  )
}

/** How a usable entry stands against Moly's servers. */
export function importStatus(
  entry: UsableEntry,
  servers: McpServerConfig[]
): { status: 'new'; reason: null } | { status: 'added' | 'refused'; reason: string } {
  const named = servers.find(({ name }) => name === entry.name)
  if (named === undefined) return { status: 'new', reason: null }
  if (sameDefinition(entry, named)) return { status: 'added', reason: t('errors.mcp.importAdded') }
  return { status: 'refused', reason: t('errors.mcp.importNameTaken', { name: entry.name }) }
}

const shown = (file: string): string => withTilde(file, paths.realHome(), platform)

// A usable entry passed the credential checks, so its address and command line carry no secret.
// Shown as saveMcpServer stores them, trimmed.
function detail(entry: UsableEntry): string {
  return entry.transport === 'http'
    ? entry.url.trim()
    : [entry.command.trim(), ...entry.args].join(' ')
}

function values(entry: UsableEntry): McpImportValues {
  if (entry.transport === 'http') {
    if (entry.headerName === null) return { copied: [], missing: [], variables: [] }
    return entry.headerValue === null
      ? {
          copied: [],
          missing: [entry.headerName],
          variables: entry.headerVariable === null ? [] : [entry.headerVariable]
        }
      : { copied: [entry.headerName], missing: [], variables: [] }
  }
  const copied = Object.keys(entry.envValues)
  const missing = entry.envNames.filter((name) => !copied.includes(name))
  return { copied, missing, variables: [] }
}

/** Lists the importable servers without any of their values. */
export async function scanMcpImports(state: AppState): Promise<McpImportScan> {
  const { found, unreadable } = await findMcpImports(state)
  const rows = found.map(({ key, file, source, entry }): McpImportRow => {
    const row = { key, name: entry.name, file: shown(file), source, project: entry.project }
    if (entry.reason !== null) {
      return {
        ...row,
        detail: null,
        values: null,
        transport: null,
        status: 'refused',
        reason: entry.reason
      }
    }
    return {
      ...row,
      detail: detail(entry),
      values: values(entry),
      transport: entry.transport,
      ...importStatus(entry, state.mcpServers)
    }
  })
  return {
    rows,
    unreadable: unreadable.map(({ file, reason }) => ({ file: shown(file), reason }))
  }
}
