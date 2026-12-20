import { resolve } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import { isRecord } from '../../shared/record'
import type { McpImportSource, McpServerInput } from '../../shared/types'
import { t, type StringKey } from '../../renderer/src/strings/t'
import { maskCommandLine, maskUrl } from '../config/readers/mask'
import { mcpServerProblem } from '../space-settings'

interface EntryBase {
  name: string
  /** The project folder ~/.claude.json keeps the entry for; null for every other entry, including a .mcp.json's, whose folder the caller knows. */
  project: string | null
}

export interface RefusedEntry extends EntryBase {
  reason: string
}

// Literal values stay in the main process. A header or variable without one needs a value from the person.
export interface HttpEntry extends EntryBase {
  transport: 'http'
  url: string
  headerName: string | null
  headerValue: string | null
  /** The environment variable the file takes the header value from. */
  headerVariable: string | null
  reason: null
}

export interface StdioEntry extends EntryBase {
  transport: 'stdio'
  command: string
  args: string[]
  envNames: string[]
  envValues: Record<string, string>
  reason: null
}

export type UsableEntry = HttpEntry | StdioEntry

export type ImportableEntry = RefusedEntry | UsableEntry

interface Header {
  name: string
  value: string | null
  variable?: string
}

type Transport = 'http' | 'stdio'

// Both formats read into this shape. `neededEnv` names variables that carry no value in the file.
interface Definition {
  transport: Transport
  command: string | undefined
  url: string | undefined
  args: string[]
  envValues: Record<string, string>
  neededEnv: string[]
  headers: Header[]
  hasWorkingDirectory: boolean
  hasHeaderHelper: boolean
  hasForeignFields: boolean
}

// The fields only one transport reads; one set on the other transport would be dropped by the import.
const CLAUDE_FIELDS: Record<Transport, string[]> = {
  http: ['url', 'headers', 'headersHelper'],
  stdio: ['command', 'args', 'env']
}
const CODEX_FIELDS: Record<Transport, string[]> = {
  http: ['url', 'http_headers', 'env_http_headers', 'bearer_token_env_var', 'http_headers_helper'],
  stdio: ['command', 'args', 'env', 'env_vars']
}

class Refusal extends Error {
  constructor(readonly key: StringKey) {
    super(key)
  }
}

function refuse(key: StringKey): never {
  throw new Refusal(key)
}

export class UnreadableImport extends Error {
  constructor() {
    super(t('errors.mcp.importUnreadable'))
  }
}

function unreadable(): never {
  throw new UnreadableImport()
}

const isString = (value: unknown): value is string => typeof value === 'string'
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isString)
const isStringRecord = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every(isString)

function optional<T>(value: unknown, check: (value: unknown) => value is T): T | undefined {
  if (value === undefined) return undefined
  return check(value) ? value : refuse('errors.mcp.importFieldInvalid')
}

function literalHeaders(record: Record<string, string> | undefined): Header[] {
  return Object.entries(record ?? {}).map(([name, value]) => ({
    name,
    value: value === '' ? null : value
  }))
}

function hasForeignFields(
  entry: Record<string, unknown>,
  transport: Transport,
  fields: Record<Transport, string[]>
): boolean {
  return fields[transport === 'http' ? 'stdio' : 'http'].some((field) => entry[field] !== undefined)
}

function claudeTransport(type: string | undefined, hasCommand: boolean): Transport {
  const transport = type ?? (hasCommand ? 'stdio' : undefined)
  if (transport === 'http' || transport === 'stdio') return transport
  return refuse(transport === 'sse' ? 'errors.mcp.importSse' : 'errors.mcp.importTypeUnknown')
}

function readClaude(entry: Record<string, unknown>): Definition {
  const command = optional(entry['command'], isString)
  const transport = claudeTransport(optional(entry['type'], isString), command !== undefined)
  return {
    transport,
    command,
    url: optional(entry['url'], isString),
    args: optional(entry['args'], isStringArray) ?? [],
    envValues: optional(entry['env'], isStringRecord) ?? {},
    neededEnv: [],
    headers: literalHeaders(optional(entry['headers'], isStringRecord)),
    hasWorkingDirectory: entry['cwd'] !== undefined,
    hasHeaderHelper: entry['headersHelper'] !== undefined,
    hasForeignFields: hasForeignFields(entry, transport, CLAUDE_FIELDS)
  }
}

function readCodex(entry: Record<string, unknown>): Definition {
  const command = optional(entry['command'], isString)
  const url = optional(entry['url'], isString)
  if ((command === undefined) === (url === undefined)) refuse('errors.mcp.importTypeUnknown')
  const transport = command === undefined ? 'http' : 'stdio'
  const bearer = optional(entry['bearer_token_env_var'], isString)
  return {
    transport,
    command,
    url,
    args: optional(entry['args'], isStringArray) ?? [],
    envValues: optional(entry['env'], isStringRecord) ?? {},
    neededEnv: optional(entry['env_vars'], isStringArray) ?? [],
    headers: [
      ...literalHeaders(optional(entry['http_headers'], isStringRecord)),
      ...Object.entries(optional(entry['env_http_headers'], isStringRecord) ?? {}).map(
        ([name, variable]) => ({ name, value: null, variable })
      ),
      ...(bearer === undefined ? [] : [{ name: 'Authorization', value: null, variable: bearer }])
    ],
    hasWorkingDirectory: entry['cwd'] !== undefined,
    hasHeaderHelper: entry['http_headers_helper'] !== undefined,
    hasForeignFields: hasForeignFields(entry, transport, CODEX_FIELDS)
  }
}

function usesSubstitution(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('${')
  if (Array.isArray(value)) return value.some(usesSubstitution)
  if (isRecord(value)) {
    return Object.entries(value).some(
      ([key, item]) => usesSubstitution(key) || usesSubstitution(item)
    )
  }
  return false
}

function buildHttp(name: string, project: string | null, definition: Definition): HttpEntry {
  const url = definition.url ?? ''
  if (maskUrl(url) !== url) refuse('errors.mcp.importCredential')
  if (definition.headers.length > 1) refuse('errors.mcp.importHeaders')
  const header = definition.headers[0]
  const server: McpServerInput = {
    name,
    transport: 'http',
    url,
    ...(header ? { headerName: header.name } : {})
  }
  const problem = mcpServerProblem(server, [])
  if (problem !== null) refuse(problem)
  return {
    name,
    project,
    transport: 'http',
    url,
    headerName: header?.name ?? null,
    headerValue: header?.value ?? null,
    headerVariable: header?.variable ?? null,
    reason: null
  }
}

function buildStdio(name: string, project: string | null, definition: Definition): StdioEntry {
  const command = definition.command ?? ''
  const words = [command, ...definition.args]
  if (maskCommandLine(words) !== words.join(' ')) refuse('errors.mcp.importCredential')
  const envNames = [...new Set([...Object.keys(definition.envValues), ...definition.neededEnv])]
  const problem = mcpServerProblem({ name, transport: 'stdio', command }, envNames)
  if (problem !== null) refuse(problem)
  return {
    name,
    project,
    transport: 'stdio',
    command,
    args: definition.args,
    envNames,
    envValues: Object.fromEntries(
      Object.entries(definition.envValues).filter(([, value]) => value)
    ),
    reason: null
  }
}

function build(name: string, project: string | null, definition: Definition): ImportableEntry {
  if (definition.hasHeaderHelper) refuse('errors.mcp.importHeaderHelper')
  if (definition.hasWorkingDirectory) refuse('errors.mcp.importWorkingDirectory')
  if (definition.hasForeignFields) refuse('errors.mcp.importFieldsUnused')
  return definition.transport === 'http'
    ? buildHttp(name, project, definition)
    : buildStdio(name, project, definition)
}

function parseEntry(
  source: McpImportSource,
  name: string,
  project: string | null,
  value: unknown
): ImportableEntry {
  try {
    if (!isRecord(value)) refuse('errors.mcp.importTypeUnknown')
    if (usesSubstitution(value)) refuse('errors.mcp.importSubstitution')
    return build(name, project, source === 'codex' ? readCodex(value) : readClaude(value))
  } catch (error) {
    if (error instanceof Refusal) return { name, project, reason: t(error.key) }
    throw error
  }
}

function readDocument(source: McpImportSource, text: string): Record<string, unknown> {
  let document: unknown
  try {
    document = source === 'codex' ? parseToml(text) : JSON.parse(text)
  } catch {
    return unreadable()
  }
  return isRecord(document) ? document : unreadable()
}

function serversIn(value: unknown): [string, unknown][] {
  if (value === undefined) return []
  return isRecord(value) ? Object.entries(value) : unreadable()
}

// A project Claude Code keeps no usable servers for is skipped; the rest of the file still reads.
function projectServers(
  document: Record<string, unknown>,
  projectPaths: readonly string[]
): { project: string; servers: [string, unknown][] }[] {
  const projects = document['projects']
  if (!isRecord(projects)) return []
  const kept = new Map<string, Record<string, unknown>>()
  for (const [path, entry] of Object.entries(projects)) {
    const servers = isRecord(entry) ? entry['mcpServers'] : undefined
    if (isRecord(servers) && !kept.has(resolve(path))) kept.set(resolve(path), servers)
  }
  return [...new Map(projectPaths.map((path) => [resolve(path), path]))].flatMap(
    ([resolved, project]) => {
      const servers = kept.get(resolved)
      return servers ? [{ project, servers: Object.entries(servers) }] : []
    }
  )
}

/** Reads the MCP servers a person already set up for Claude Code or Codex; throws when the file cannot be read. */
export function parseImportable(
  source: McpImportSource,
  text: string,
  projectPaths: readonly string[]
): ImportableEntry[] {
  const document = readDocument(source, text)
  const groups: { project: string | null; servers: [string, unknown][] }[] = [
    {
      project: null,
      servers: serversIn(document[source === 'codex' ? 'mcp_servers' : 'mcpServers'])
    },
    ...(source === 'claude-user' ? projectServers(document, projectPaths) : [])
  ]
  return groups.flatMap(({ project, servers }) =>
    servers.map(([name, value]) => parseEntry(source, name, project, value))
  )
}
